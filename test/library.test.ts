import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Server } from "node:http";
import { expect, test } from "vitest";
import { createTeacherApp } from "../server/teacher-app.js";
import { createParticipantApp } from "../server/participant-app.js";
import { openDatabase } from "../server/database.js";
import { Library, nextMonth } from "../server/library.js";

test("folders, archive and bin preserve answers and expire the entire discarded subtree", async () => {
  const directory = await mkdtemp(join(tmpdir(), "pinboard-library-"));
  const databasePath = join(directory, "test.sqlite");
  const database = openDatabase(databasePath);
  const servers: Server[] = [];
  async function start(app: ReturnType<typeof createTeacherApp>) {
    const server = await new Promise<Server>((resolve) => {
      const listening = app.listen(0, "127.0.0.1", () => resolve(listening));
    });
    servers.push(server);
    const address = server.address();
    if (!address || typeof address === "string") throw new Error("No test port");
    return `http://127.0.0.1:${address.port}`;
  }
  try {
    const teacher = await start(createTeacherApp({ databasePath }));
    const participant = await start(createParticipantApp({ databasePath }));
    async function api(path: string, method = "GET", body?: unknown, expected = 200) {
      const response = await fetch(teacher + path, { method,
        headers: { "content-type": "application/json" }, body: body && JSON.stringify(body) });
      expect(response.status).toBe(expected);
      return expected === 204 ? undefined : response.json();
    }
    const event = await api("/api/activities", "POST", {
      title: "Saved lesson", prompt: "One word?", type: "brainstorm", identityMode: "anonymous", entryLimit: 3, maxEntryLength: 60,
    }, 201);
    const folder = await api("/api/library/folders", "POST", { name: "Class A" }, 201);
    const child = await api("/api/library/folders", "POST", { name: "Week one", parentId: folder.id }, 201);
    const change = (id: string, body: unknown, expected = 204) => api("/api/library/" + id, "PATCH", body, expected);
    await change(event.id, { action: "move", parentId: child.id });
    await change(folder.id, { action: "move", parentId: child.id }, 409);
    await change(folder.id, { action: "move", parentId: event.id }, 409);
    await api("/api/activities/" + event.id + "/state", "PATCH", { state: "open" });
    const session = await api("/api/activities/" + event.id + "/sessions", "POST", { publicBaseUrl: participant }, 201);
    const studentPath = participant + "/api/sessions/" + session.joinToken;
    const student = await fetch(studentPath + "/join", { method: "POST", headers: { "content-type": "application/json" }, body: "{}" }).then((r) => r.json());
    expect((await fetch(studentPath + "/brainstorm", { method: "POST",
      headers: { "content-type": "application/json", authorization: "Bearer " + student.capability },
      body: JSON.stringify({ text: "Saved answer" }),
    })).status).toBe(201);
    await change(event.id, { action: "archive" });
    expect((await api("/api/activities")).length).toBe(0);
    expect((await api("/api/library")).items.find((item: { id: string }) => item.id === event.id).archivedAt).toBeTruthy();
    await change(event.id, { action: "unarchive" });
    expect((await api("/api/activities/" + event.id + "/results")).rawResponseCount).toBe(1);
    await change(folder.id, { action: "trash" });
    const discarded = (await api("/api/library")).items;
    const root = discarded.find((item: { id: string }) => item.id === folder.id);
    expect(root.expiresAt).toBe(nextMonth(new Date(root.trashedAt)));
    expect(discarded.every((item: { trashRoot: string }) => item.trashRoot === folder.id)).toBe(true);
    expect((await api("/api/activities")).length).toBe(0);
    await api("/api/activities/" + event.id + "/state", "PATCH", { state: "open" }, 409);
    expect((await fetch(studentPath)).status).toBe(404);
    await change(folder.id, { action: "restore" });
    const restored = (await api("/api/library")).items;
    expect(restored.every((item: { expiresAt: string | null }) => item.expiresAt === null)).toBe(true);
    expect(restored.find((item: { id: string }) => item.id === event.id).parentId).toBe(child.id);
    expect((await api("/api/activities/" + event.id + "/results")).rawResponseCount).toBe(1);
    await change(folder.id, { action: "trash" });
    const store = new Library(database);
    const expiry = store.get(folder.id)!.expires_at!;
    store.purge(new Date(new Date(expiry).getTime() - 1).toISOString());
    expect(store.get(event.id)).toBeDefined();
    store.purge(expiry);
    expect(store.list()).toEqual([]);
    expect(database.prepare("SELECT * FROM brainstorm_responses").all()).toEqual([]);
    const fresh = new Library(openDatabase(databasePath));
    fresh.sync();
    expect(fresh.list()).toEqual([]);
    expect(nextMonth(new Date("2026-01-31T12:00:00Z"))).toBe("2026-02-28T12:00:00.000Z");
  } finally {
    await Promise.all(servers.map((server) => new Promise<void>((resolve) => { server.close(() => resolve()); server.closeAllConnections(); })));
    database.close();
    await rm(directory, { recursive: true });
  }
});
