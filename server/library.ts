import { randomUUID } from "node:crypto";
import type { DatabaseSync } from "node:sqlite";
import { transact } from "./database.js";
import type { Express } from "express";
import { z } from "zod";

type Item = {
  id: string;
  kind: "folder" | "event";
  activity_id: string | null;
  name: string;
  parent_id: string | null;
  archived_at: string | null;
  trashed_at: string | null;
  expires_at: string | null;
  trash_root: string | null;
  created_at: string;
  updated_at: string;
};

export function nextMonth(date: Date) {
  const result = new Date(date);
  const day = result.getUTCDate();
  result.setUTCDate(1);
  result.setUTCMonth(result.getUTCMonth() + 1);
  const lastDay = new Date(Date.UTC(result.getUTCFullYear(), result.getUTCMonth() + 1, 0)).getUTCDate();
  result.setUTCDate(Math.min(day, lastDay));
  return result.toISOString();
}

export class Library {
  constructor(private database: DatabaseSync) {}

  sync() {
    this.database.prepare(`
      INSERT OR IGNORE INTO library_items (id, kind, activity_id, name, created_at, updated_at)
      SELECT id, 'event', id, title, created_at, updated_at FROM activities
    `).run();
  }

  get(id: string) {
    return this.database.prepare("SELECT * FROM library_items WHERE id = ?").get(id) as Item | undefined;
  }

  subtree(id: string) {
    return this.database.prepare(`
      WITH RECURSIVE descendants(id) AS (
        SELECT id FROM library_items WHERE id = ?
        UNION ALL SELECT child.id FROM library_items child JOIN descendants ON child.parent_id = descendants.id
      ) SELECT item.* FROM library_items item JOIN descendants ON item.id = descendants.id
    `).all(id) as Item[];
  }

  purge(now = new Date().toISOString()) {
    transact(this.database, () => {
      const expired = this.database.prepare("SELECT id FROM library_items WHERE expires_at <= ?").all(now) as Array<{ id: string }>;
      const eraseActivity = this.database.prepare("DELETE FROM activities WHERE id = ?");
      const eraseItem = this.database.prepare("DELETE FROM library_items WHERE id = ?");
      for (const item of expired) {
        const descendants = this.subtree(item.id);
        for (const child of descendants) if (child.activity_id) eraseActivity.run(child.activity_id);
        for (const child of descendants.reverse()) eraseItem.run(child.id);
      }
    });
  }

  list() {
    return this.database.prepare(`
      SELECT item.*, COALESCE(activity.title, item.name) AS display_name,
        activity.type, activity.state, COALESCE(activity.updated_at, item.updated_at) AS activity_updated_at,
        (SELECT count(*) FROM brainstorm_responses WHERE activity_id = item.activity_id)
        + (SELECT count(*) FROM mcq_responses WHERE activity_id = item.activity_id) AS response_count
      FROM library_items item LEFT JOIN activities activity ON activity.id = item.activity_id
    `).all().map((raw) => {
      const row = raw as Item & { display_name: string; type: string | null; state: string | null; activity_updated_at: string; response_count: number };
      return {
        id: row.id, kind: row.kind, name: row.display_name, parentId: row.parent_id,
        archivedAt: row.archived_at, trashedAt: row.trashed_at, expiresAt: row.expires_at,
        trashRoot: row.trash_root, createdAt: row.created_at,
        updatedAt: row.updated_at > row.activity_updated_at ? row.updated_at : row.activity_updated_at,
        type: row.type, state: row.state, responseCount: row.response_count,
      };
    });
  }

  folder(name: string, parentId: string | null) {
    const now = new Date().toISOString();
    const id = randomUUID();
    this.database.prepare("INSERT INTO library_items (id,kind,name,parent_id,created_at,updated_at) VALUES (?, 'folder', ?, ?, ?, ?)")
      .run(id, name, parentId, now, now);
    return id;
  }

  validParent(parent: string | null) {
    if (!parent) return true;
    const item = this.get(parent);
    return item?.kind === "folder" && !item.trashed_at && !item.archived_at;
  }

  change(id: string, action: string, name?: string, parentId?: string | null) {
    return transact(this.database, () => {
      const item = this.get(id);
      if (!item) throw new Error("item_not_found");
      const now = new Date().toISOString();
      const affected: string[] = [];
      if (action === "restore") {
        if (!item.trashed_at || item.trash_root !== id) throw new Error("restore_parent_first");
        const parent = item.parent_id && this.validParent(item.parent_id) ? item.parent_id : null;
        this.database.prepare("UPDATE library_items SET parent_id = ? WHERE id = ?").run(parent, id);
        this.database.prepare("UPDATE library_items SET trashed_at=NULL, expires_at=NULL, trash_root=NULL, updated_at=? WHERE trash_root=?").run(now, id);
        return affected;
      }
      if (item.trashed_at) throw new Error("item_in_bin");
      if (action === "trash") {
        const expiry = nextMonth(new Date(now));
        for (const child of this.subtree(id)) {
          if (child.trashed_at) continue;
          this.database.prepare("UPDATE library_items SET trashed_at=?, expires_at=?, trash_root=?, updated_at=? WHERE id=?")
            .run(now, expiry, id, now, child.id);
          if (child.activity_id) affected.push(child.activity_id);
        }
      } else if (action === "move") {
        if (!this.validParent(parentId ?? null) || this.subtree(id).some((node) => node.id === parentId)) throw new Error("invalid_folder");
        this.database.prepare("UPDATE library_items SET parent_id=?,updated_at=? WHERE id=?").run(parentId ?? null, now, id);
      } else if (action === "rename") {
        if (!name) throw new Error("name_required");
        this.database.prepare("UPDATE library_items SET name=?,updated_at=? WHERE id=?").run(name, now, id);
        if (item.activity_id) this.database.prepare("UPDATE activities SET title=?,updated_at=? WHERE id=?").run(name, now, item.activity_id);
      } else if (action === "archive" || action === "unarchive") {
        if (item.kind !== "event") throw new Error("only_events_can_be_archived");
        this.database.prepare("UPDATE library_items SET archived_at=?,updated_at=? WHERE id=?").run(action === "archive" ? now : null, now, id);
        if (action === "archive" && item.activity_id) affected.push(item.activity_id);
      }
      for (const activityId of affected) {
        this.database.prepare("UPDATE activities SET state='closed', board_visibility='hidden', updated_at=? WHERE id=?").run(now, activityId);
        this.database.prepare("UPDATE live_sessions SET stopped_at=? WHERE activity_id=? AND stopped_at IS NULL").run(now, activityId);
      }
      return affected;
    });
  }
}

const folderSchema = z.object({ name: z.string().trim().min(1).max(120), parentId: z.string().uuid().nullable().optional() });
const changeSchema = z.discriminatedUnion("action", [
  z.object({ action: z.literal("rename"), name: z.string().trim().min(1).max(120) }),
  z.object({ action: z.literal("move"), parentId: z.string().uuid().nullable() }),
  z.object({ action: z.enum(["trash", "restore", "archive", "unarchive"]) }),
]);

export function mountLibrary(app: Express, database: DatabaseSync, onDeactivate: (ids: string[]) => Promise<void>) {
  const library = new Library(database);
  library.sync();
  library.purge();
  const timer = setInterval(() => library.purge(), 60 * 60 * 1000);
  timer.unref();

  app.use((request, response, next) => {
    if (request.path.startsWith("/api/library") || request.path.startsWith("/api/activities")) {
      library.sync();
      library.purge();
    }
    next();
  });
  app.get("/api/library", (_request, response) => {
    response.set("Cache-Control", "no-store").json({ items: library.list() });
  });
  app.post("/api/library/folders", (request, response) => {
    const parsed = folderSchema.safeParse(request.body);
    if (!parsed.success || !library.validParent(parsed.data.parentId ?? null)) {
      response.status(400).json({ error: "invalid_folder" });
      return;
    }
    const id = library.folder(parsed.data.name, parsed.data.parentId ?? null);
    response.status(201).json({ id });
  });
  app.patch("/api/library/:id", async (request, response) => {
    const parsed = changeSchema.safeParse(request.body);
    if (!parsed.success) { response.status(400).json({ error: "invalid_change" }); return; }
    try {
      const data = parsed.data;
      const affected = library.change(request.params.id, data.action,
        "name" in data ? data.name : undefined, "parentId" in data ? data.parentId : undefined);
      await onDeactivate(affected);
      response.status(204).end();
    } catch (error) {
      const reason = error instanceof Error ? error.message : "change_failed";
      response.status(reason === "item_not_found" ? 404 : 409).json({ error: reason });
    }
  });
  return library;
}
