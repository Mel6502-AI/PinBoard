import { randomUUID } from "node:crypto";
import express from "express";
import QRCode from "qrcode";
import { z } from "zod";
import { openDatabase, transact } from "./database.js";
import { TunnelRateLimit, type Relay } from "./relay.js";
import { createSecret, hashSecret } from "./security.js";
import { mountLibrary } from "./library.js";

const colorSchema = z.string().regex(/^#[0-9a-fA-F]{6}$/);
const boardStyleSchema = z.object({
  background: colorSchema,
  text: colorSchema,
  accent: colorSchema,
  answers: z.tuple([colorSchema, colorSchema, colorSchema]),
}).strict();
const defaultBoardStyle = {
  background: "#ffffff", text: "#202546", accent: "#53756a",
  answers: ["#2258a9", "#a73258", "#147354"],
};

const commonActivitySchema = z.object({
  folderId: z.string().uuid().optional(),
  title: z.string().trim().min(1).max(120),
  prompt: z.string().trim().min(1).max(500),
  identityMode: z.enum(["anonymous", "nickname"]),
  boardStyle: boardStyleSchema.optional(),
});

const createBrainstormSchema = commonActivitySchema.extend({
  type: z.literal("brainstorm"),
  entryLimit: z.number().int().min(1).max(10),
  maxEntryLength: z.number().int().min(1).max(100),
});

const createMcqSchema = commonActivitySchema.extend({
  type: z.literal("mcq"),
  selectionMode: z.enum(["single", "multiple"]),
  options: z
    .array(z.object({ text: z.string().trim().min(1).max(160), correct: z.boolean() }))
    .min(2)
    .max(8),
});

function validKey(mode: string | null, options: Array<{ correct: boolean }>) {
  return mode !== "single" || options.filter(option => option.correct).length <= 1;
}

const createActivitySchema = z.discriminatedUnion("type", [createBrainstormSchema, createMcqSchema])
  .refine(data => data.type !== "mcq" || validKey(data.selectionMode, data.options));

type ActivityRow = {
  id: string;
  type: "brainstorm" | "mcq";
  title: string;
  prompt: string;
  identity_mode: "anonymous" | "nickname";
  state: "draft" | "open" | "closed";
  board_visibility: "hidden" | "revealed";
  entry_limit: number | null;
  max_entry_length: number | null;
  selection_mode: "single" | "multiple" | null;
  created_at: string;
  updated_at: string;
};

function presentBaseActivity(row: ActivityRow) {
  return {
    id: row.id,
    type: row.type,
    title: row.title,
    prompt: row.prompt,
    identityMode: row.identity_mode,
    state: row.state,
    boardVisibility: row.board_visibility,
    entryLimit: row.entry_limit,
    maxEntryLength: row.max_entry_length,
    selectionMode: row.selection_mode,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

const editActivitySchema = z
  .object({
    title: z.string().trim().min(1).max(120).optional(),
    prompt: z.string().trim().min(1).max(500).optional(),
    identityMode: z.enum(["anonymous", "nickname"]).optional(),
    entryLimit: z.number().int().min(1).max(10).optional(),
    maxEntryLength: z.number().int().min(1).max(100).optional(),
    selectionMode: z.enum(["single", "multiple"]).optional(),
    boardStyle: boardStyleSchema.optional(),
    options: z
      .array(z.object({ text: z.string().trim().min(1).max(160), correct: z.boolean() }))
      .min(2)
      .max(8)
      .optional(),
  })
  .refine((value) => Object.keys(value).length > 0);

export function createTeacherApp({
  databasePath,
  relay,
  practice = false,
  desktop = false,
  participantOrigin = "http://127.0.0.1:4311",
}: {
  databasePath: string;
  relay?: Relay;
  practice?: boolean;
  desktop?: boolean;
  participantOrigin?: string;
}) {
  const database = openDatabase(databasePath);
  const readStyle = database.prepare("SELECT config FROM activity_styles WHERE activity_id = ?");
  const writeStyle = database.prepare("INSERT INTO activity_styles (activity_id, config) VALUES (?, ?) ON CONFLICT(activity_id) DO UPDATE SET config = excluded.config");
  const optionQuery = database.prepare("SELECT id, text, correct FROM mcq_options WHERE activity_id = ? ORDER BY position");
  const votes = database.prepare("SELECT 1 FROM mcq_responses WHERE activity_id = ? LIMIT 1");
  function readOptions(id: string) {
    const rows = optionQuery.all(id) as Array<{ id: string; text: string; correct: number }>;
    return rows.map(option => ({ ...option, correct: option.correct === 1 }));
  }

  function presentActivity(row: ActivityRow) {
    const style = readStyle.get(row.id) as { config: string } | undefined;
    return {
      ...presentBaseActivity(row),
      boardStyle: style ? JSON.parse(style.config) : defaultBoardStyle,
      ...(row.type === "mcq" ? { options: readOptions(row.id), hasVotes: Boolean(votes.get(row.id)) } : {}),
    };
  }
  const app = express();
  let liveSession: { activityId: string; roundId: string; joinToken: string; joinUrl: string; qrDataUrl: string; expiresAt: string } | undefined;
  const latestRound = database.prepare("SELECT round_id AS id FROM live_sessions WHERE activity_id = ? ORDER BY rowid DESC LIMIT 1");
  const findRound = database.prepare("SELECT 1 FROM live_sessions WHERE activity_id = ? AND round_id = ? LIMIT 1");
  let creatingSession = false;
  let startingRelay = false;
  app.disable("x-powered-by");
  app.use("/api", (request, response, next) => {
    response.set("Cache-Control", "no-store");
    const origin = request.get("origin");
    if (origin && origin !== "http://" + request.get("host")) {
      response.status(403).json({ error: "origin_not_allowed" });
      return;
    }
    next();
  });
  app.use(express.json({ limit: "16kb" }));
  app.get("/api/studio", (_request, response) => response.json({ practice, desktop, networks: relay?.networks?.() ?? [] }));
  const library = mountLibrary(app, database, async (ids) => {
    if (liveSession && ids.includes(liveSession.activityId)) {
      liveSession = undefined;
      if (relay) await relay.stop();
    }
  });

  app.use("/api/activities/:activityId", (request, response, next) => {
    const item = library.get(request.params.activityId);
    if (item?.trashed_at || (item?.archived_at && request.method !== "GET")) {
      response.status(409).json({ error: item.trashed_at ? "event_in_bin" : "event_archived" });
      return;
    }
    next();
  });

  app.get("/api/activities", (_request, response) => {
    const rows = database
      .prepare(`SELECT activities.* FROM activities
        JOIN library_items item ON item.activity_id=activities.id
        WHERE item.trashed_at IS NULL AND item.archived_at IS NULL ORDER BY activities.updated_at DESC`)
      .all() as ActivityRow[];
    response.json(rows.map(presentActivity));
  });

  app.get("/api/activities/:activityId", (request, response) => {
    const row = database.prepare("SELECT * FROM activities WHERE id = ?").get(request.params.activityId) as ActivityRow | undefined;
    if (!row || library.get(row.id)?.archived_at) {
      response.status(404).json({ error: "activity_not_found" });
      return;
    }
    response.json(presentActivity(row));
  });

  app.post("/api/relay/start", async (request, response) => {
    if (!relay) {
      response.status(503).json({ error: "relay_not_configured" });
      return;
    }
    if (request.body?.localUrl !== undefined && request.body.localUrl !== participantOrigin) {
      response.status(400).json({ error: "invalid_local_url" });
      return;
    }
    if (startingRelay || creatingSession || (liveSession && liveSession.expiresAt > new Date().toISOString())) {
      response.status(409).json({ error: "live_session_already_open" });
      return;
    }
    const network = request.body?.network;
    if (network !== undefined && (typeof network !== "string" || !relay.networks?.().includes(network))) {
      response.status(400).json({ error: "network_unavailable" });
      return;
    }
    startingRelay = true;
    try {
      const publicBaseUrl = await relay.start(participantOrigin, network);
      response.json({ publicBaseUrl });
    } catch (error) {
      if (error instanceof TunnelRateLimit) {
        response.set("Retry-After", String(error.retryAfter)).status(429).json({ error: "relay_rate_limited" });
        return;
      }
      response.status(503).json({ error: "relay_unavailable" });
    } finally {
      startingRelay = false;
    }
  });

  app.post("/api/relay/stop", async (request, response) => {
    if (request.body?.joinToken !== undefined && request.body.joinToken !== liveSession?.joinToken) {
      response.status(409).json({ error: "live_session_already_open" });
      return;
    }
    if (liveSession) {
      database.prepare("UPDATE live_sessions SET stopped_at = ? WHERE join_token_hash = ? AND stopped_at IS NULL")
        .run(new Date().toISOString(), hashSecret(liveSession.joinToken));
      liveSession = undefined;
    }
    if (relay) await relay.stop();
    response.status(204).end();
  });

  app.get("/api/relay/session", (_request, response) => {
    response.set("Cache-Control", "no-store");
    if (liveSession && liveSession.expiresAt > new Date().toISOString()) {
      response.json(liveSession);
    } else {
      response.status(204).end();
    }
  });

  app.post("/api/activities", (request, response) => {
    const parsed = createActivitySchema.safeParse(request.body);
    if (!parsed.success) {
      response.status(400).json({ error: "invalid_activity", issues: parsed.error.issues });
      return;
    }

    if (parsed.data.folderId && !library.validParent(parsed.data.folderId)) {
      response.status(400).json({ error: "invalid_folder" });
      return;
    }
    const now = new Date().toISOString();
    const activity: ActivityRow = {
      id: randomUUID(),
      type: parsed.data.type,
      title: parsed.data.title,
      prompt: parsed.data.prompt,
      identity_mode: parsed.data.identityMode,
      state: "draft",
      board_visibility: "hidden",
      entry_limit: parsed.data.type === "brainstorm" ? parsed.data.entryLimit : null,
      max_entry_length: parsed.data.type === "brainstorm" ? parsed.data.maxEntryLength : null,
      selection_mode: parsed.data.type === "mcq" ? parsed.data.selectionMode : null,
      created_at: now,
      updated_at: now,
    };

    const insertActivity = database.prepare(`
        INSERT INTO activities (
          id, type, title, prompt, identity_mode, state, board_visibility,
          entry_limit, max_entry_length, selection_mode, created_at, updated_at
        ) VALUES (
          @id, @type, @title, @prompt, @identity_mode, @state, @board_visibility,
          @entry_limit, @max_entry_length, @selection_mode, @created_at, @updated_at
        )
      `);
    const insertOption = database.prepare(`
      INSERT INTO mcq_options (id, activity_id, position, text, correct)
      VALUES (?, ?, ?, ?, ?)
    `);
    transact(database, () => {
      insertActivity.run(activity);
      if (parsed.data.folderId) {
        library.sync();
        library.change(activity.id, "move", undefined, parsed.data.folderId);
      }
      if (parsed.data.boardStyle) writeStyle.run(activity.id, JSON.stringify(parsed.data.boardStyle));
      if (parsed.data.type === "mcq") {
        parsed.data.options.forEach((option, position) => {
          insertOption.run(randomUUID(), activity.id, position, option.text, option.correct ? 1 : 0);
        });
      }
    });

    response.status(201).json(presentActivity(activity));
  });

  app.patch("/api/activities/:activityId", (request, response) => {
    const parsed = editActivitySchema.safeParse(request.body);
    const current = database
      .prepare("SELECT * FROM activities WHERE id = ?")
      .get(request.params.activityId) as ActivityRow | undefined;
    if (!current) {
      response.status(404).json({ error: "activity_not_found" });
      return;
    }
    if (!parsed.success) {
      response.status(400).json({ error: "invalid_activity" });
      return;
    }
    if (current.type === "brainstorm" && (parsed.data.selectionMode || parsed.data.options)) {
      response.status(400).json({ error: "invalid_activity_fields" });
      return;
    }
    if (current.type === "mcq" && (parsed.data.entryLimit || parsed.data.maxEntryLength)) {
      response.status(400).json({ error: "invalid_activity_fields" });
      return;
    }

    const updated: ActivityRow = {
      ...current,
      title: parsed.data.title ?? current.title,
      prompt: parsed.data.prompt ?? current.prompt,
      identity_mode: parsed.data.identityMode ?? current.identity_mode,
      entry_limit: parsed.data.entryLimit ?? current.entry_limit,
      max_entry_length: parsed.data.maxEntryLength ?? current.max_entry_length,
      selection_mode: parsed.data.selectionMode ?? current.selection_mode,
      updated_at: new Date().toISOString(),
    };
    // Votes reference option IDs across every saved round. Only recreate options
    // for a real change to a question that has never received a vote.
    let replaceOptions = false;
    if (current.type === "mcq" && (parsed.data.options || parsed.data.selectionMode)) {
      const existing = readOptions(current.id);
      const options = parsed.data.options ?? existing;
      replaceOptions = options.length !== existing.length ||
        options.some((item, i) => item.text !== existing[i].text || item.correct !== existing[i].correct);
      if ((replaceOptions || updated.selection_mode !== current.selection_mode) && votes.get(current.id)) {
        response.status(409).json({ error: "choices_have_votes" });
        return;
      }
      if (!validKey(updated.selection_mode, options)) {
        response.status(400).json({ error: "invalid_answer_key" });
        return;
      }
    }
    const updateActivity = database.prepare(`
      UPDATE activities
      SET title = @title, prompt = @prompt, identity_mode = @identity_mode,
          entry_limit = @entry_limit, max_entry_length = @max_entry_length,
          selection_mode = @selection_mode, updated_at = @updated_at
      WHERE id = @id
    `);
    const deleteOptions = database.prepare("DELETE FROM mcq_options WHERE activity_id = ?");
    const insertOption = database.prepare(`
      INSERT INTO mcq_options (id, activity_id, position, text, correct)
      VALUES (?, ?, ?, ?, ?)
    `);
    transact(database, () => {
      const { id, title, prompt, identity_mode, entry_limit, max_entry_length, selection_mode, updated_at } = updated;
      updateActivity.run({ id, title, prompt, identity_mode, entry_limit, max_entry_length, selection_mode, updated_at });
      if (parsed.data.boardStyle) writeStyle.run(updated.id, JSON.stringify(parsed.data.boardStyle));
      if (replaceOptions && parsed.data.options) {
        deleteOptions.run(updated.id);
        parsed.data.options.forEach((option, position) => {
          insertOption.run(randomUUID(), updated.id, position, option.text, option.correct ? 1 : 0);
        });
      }
    });
    response.json(presentActivity(updated));
  });

  app.post("/api/activities/:activityId/duplicate", (request, response) => {
    const source = database
      .prepare("SELECT * FROM activities WHERE id = ?")
      .get(request.params.activityId) as ActivityRow | undefined;
    if (!source) {
      response.status(404).json({ error: "activity_not_found" });
      return;
    }
    const now = new Date().toISOString();
    const duplicate: ActivityRow = {
      ...source,
      id: randomUUID(),
      title: `${source.title.slice(0, 113)} (copy)`,
      state: "draft",
      board_visibility: "hidden",
      created_at: now,
      updated_at: now,
    };
    const sourceOptions = database
      .prepare("SELECT position, text, correct FROM mcq_options WHERE activity_id = ? ORDER BY position")
      .all(source.id) as Array<{ position: number; text: string; correct: number }>;
    const insertActivity = database.prepare(`
      INSERT INTO activities (
        id, type, title, prompt, identity_mode, state, board_visibility,
        entry_limit, max_entry_length, selection_mode, created_at, updated_at
      ) VALUES (
        @id, @type, @title, @prompt, @identity_mode, @state, @board_visibility,
        @entry_limit, @max_entry_length, @selection_mode, @created_at, @updated_at
      )
    `);
    const insertOption = database.prepare(`
      INSERT INTO mcq_options (id, activity_id, position, text, correct)
      VALUES (?, ?, ?, ?, ?)
    `);
    transact(database, () => {
      insertActivity.run(duplicate);
      const style = readStyle.get(source.id) as { config: string } | undefined;
      if (style) writeStyle.run(duplicate.id, style.config);
      for (const option of sourceOptions) {
        insertOption.run(randomUUID(), duplicate.id, option.position, option.text, option.correct);
      }
    });
    response.status(201).json(presentActivity(duplicate));
  });

  app.delete("/api/activities/:activityId", (request, response) => {
    if (request.query.confirm !== "true") {
      response.status(400).json({ error: "confirmation_required" });
      return;
    }
    if (!library.get(request.params.activityId)) {
      response.status(404).json({ error: "activity_not_found" });
      return;
    }
    const ids = library.change(request.params.activityId, "trash");
    if (liveSession && ids.includes(liveSession.activityId)) {
      liveSession = undefined;
      if (relay) void relay.stop();
    }
    response.status(204).end();
  });

  app.patch("/api/activities/:activityId/state", (request, response) => {
    const parsed = z.object({ state: z.enum(["draft", "open", "closed"]) }).safeParse(request.body);
    if (!parsed.success) {
      response.status(400).json({ error: "invalid_state" });
      return;
    }
    const now = new Date().toISOString();
    const result = database
      .prepare("UPDATE activities SET state = ?, updated_at = ? WHERE id = ?")
      .run(parsed.data.state, now, request.params.activityId);
    if (result.changes === 0) {
      response.status(404).json({ error: "activity_not_found" });
      return;
    }
    const activity = database
      .prepare("SELECT * FROM activities WHERE id = ?")
      .get(request.params.activityId) as ActivityRow;
    response.json(presentActivity(activity));
  });

  app.patch("/api/activities/:activityId/board", (request, response) => {
    const parsed = z
      .object({ visibility: z.enum(["hidden", "revealed"]) })
      .safeParse(request.body);
    if (!parsed.success) {
      response.status(400).json({ error: "invalid_board_visibility" });
      return;
    }
    const now = new Date().toISOString();
    const result = database
      .prepare("UPDATE activities SET board_visibility = ?, updated_at = ? WHERE id = ?")
      .run(parsed.data.visibility, now, request.params.activityId);
    if (result.changes === 0) {
      response.status(404).json({ error: "activity_not_found" });
      return;
    }
    const activity = database
      .prepare("SELECT * FROM activities WHERE id = ?")
      .get(request.params.activityId) as ActivityRow;
    response.json(presentActivity(activity));
  });

  app.get("/api/activities/:activityId/sessions", (request, response) => {
    response.set("Cache-Control", "no-store").json(database.prepare(`
      SELECT round_id AS id, MIN(created_at) AS startedAt
      FROM live_sessions WHERE activity_id = ?
      GROUP BY round_id ORDER BY MAX(rowid) DESC
    `).all(request.params.activityId));
  });

  app.post("/api/activities/:activityId/sessions", async (request, response) => {
    const parsed = z.object({
      publicBaseUrl: z.string().url(),
      replaceJoinToken: z.string().min(1).optional(),
      roundId: z.union([z.literal("original"), z.string().uuid()]).optional(),
      newRound: z.literal(true).optional(),
    }).refine((body) => !(body.roundId && body.newRound)).safeParse(request.body);
    if (!parsed.success) {
      response.status(400).json({ error: "invalid_public_base_url" });
      return;
    }
    const activity = database
      .prepare("SELECT * FROM activities WHERE id = ?")
      .get(request.params.activityId) as ActivityRow | undefined;
    if (!activity) {
      response.status(404).json({ error: "activity_not_found" });
      return;
    }
    const { publicBaseUrl, replaceJoinToken, newRound } = parsed.data;
    const previous = liveSession;
    const switching = replaceJoinToken !== undefined;
    // Only a teacher who still has the current invitation can switch in place.
    // Practice and Wi-Fi use separate listeners and always start normally.
    if (switching && (!relay?.bindSession || practice || !previous || previous.joinToken !== replaceJoinToken ||
        previous.expiresAt <= new Date().toISOString() || !previous.joinUrl.startsWith("https://") ||
        new URL(previous.joinUrl).origin !== publicBaseUrl)) {
      response.status(409).json({ error: "live_session_already_open" });
      return;
    }
    if (!switching && activity.state !== "open") {
      response.status(409).json({ error: "activity_not_open" });
      return;
    }
    if (parsed.data.roundId && !findRound.get(activity.id, parsed.data.roundId)) {
      response.status(404).json({ error: "session_record_not_found" });
      return;
    }
    if (relay && (creatingSession || startingRelay || (!switching && previous && previous.expiresAt > new Date().toISOString()))) {
      response.status(409).json({ error: "live_session_already_open" });
      return;
    }

    const joinToken = createSecret();
    const lastRound = latestRound.get(activity.id) as { id: string } | undefined;
    const roundId = newRound ? randomUUID() : parsed.data.roundId ?? lastRound?.id ?? "original";
    const joinUrl = `${publicBaseUrl.replace(/\/$/, "")}/join/${joinToken}`;
    creatingSession = true;
    try {
      if (switching && relay?.verifySwitch && !await relay.verifySwitch()) {
        response.status(503).json({ error: "relay_check_failed" });
        return;
      }
      const qrDataUrl = await QRCode.toDataURL(joinUrl, {
        errorCorrectionLevel: "M",
        margin: 4,
        width: 640,
        color: { dark: "#171711", light: "#ffffff" },
      });
      // Keep the old invitation valid until the QR is ready. An End session or
      // archive while rendering takes precedence over the pending switch.
      const createdAt = new Date();
      const now = createdAt.toISOString();
      const item = library.get(activity.id);
      if (liveSession !== previous || (switching && previous && previous.expiresAt <= now) ||
          !item || item.trashed_at || item.archived_at) {
        response.status(409).json({ error: "live_session_already_open" });
        return;
      }
      if (relay?.bindSession && !relay.bindSession(publicBaseUrl, joinToken)) {
        response.status(409).json({ error: "relay_not_ready" });
        return;
      }
      const expiresAt = new Date(createdAt.getTime() + 8 * 60 * 60 * 1000).toISOString();
      transact(database, () => {
        if (replaceJoinToken) {
          database.prepare("UPDATE live_sessions SET stopped_at = ? WHERE join_token_hash = ? AND stopped_at IS NULL")
            .run(now, hashSecret(replaceJoinToken));
          database.prepare("UPDATE activities SET state = 'open', updated_at = ? WHERE id = ?").run(now, activity.id);
        }
        database.prepare("UPDATE live_sessions SET stopped_at = ? WHERE activity_id = ? AND stopped_at IS NULL")
          .run(now, activity.id);
        database.prepare(`
          INSERT INTO live_sessions (id, activity_id, join_token_hash, public_base_url, created_at, expires_at, round_id)
          VALUES (?, ?, ?, ?, ?, ?, ?)
        `).run(randomUUID(), activity.id, hashSecret(joinToken), publicBaseUrl, now, expiresAt, roundId);
        if (newRound) database.prepare("UPDATE activities SET board_visibility = 'hidden' WHERE id = ?").run(activity.id);
      });
      const result = { activityId: activity.id, roundId, joinToken, joinUrl, qrDataUrl, expiresAt };
      if (relay) liveSession = result;
      response.status(201).json(result);
    } finally {
      creatingSession = false;
    }
  });

  app.post("/api/sessions/:joinToken/stop", (request, response) => {
    const result = database
      .prepare("UPDATE live_sessions SET stopped_at = ? WHERE join_token_hash = ? AND stopped_at IS NULL")
      .run(new Date().toISOString(), hashSecret(request.params.joinToken));
    if (result.changes === 0) {
      response.status(404).json({ error: "session_not_found" });
      return;
    }
    if (liveSession?.joinToken === request.params.joinToken) liveSession = undefined;
    response.status(204).end();
  });

  app.patch(
    "/api/activities/:activityId/responses/:responseId/moderation",
    (request, response) => {
      const parsed = z.object({ hidden: z.boolean() }).safeParse(request.body);
      if (!parsed.success) {
        response.status(400).json({ error: "invalid_moderation" });
        return;
      }
      const result = database
        .prepare(`
          UPDATE brainstorm_responses
          SET hidden = ?
          WHERE id = ? AND activity_id = ?
        `)
        .run(parsed.data.hidden ? 1 : 0, request.params.responseId, request.params.activityId);
      if (result.changes === 0) {
        response.status(404).json({ error: "response_not_found" });
        return;
      }
      response.json({ id: request.params.responseId, hidden: parsed.data.hidden });
    },
  );

  app.get("/api/activities/:activityId/results", (request, response) => {
    const activity = database
      .prepare("SELECT * FROM activities WHERE id = ?")
      .get(request.params.activityId) as ActivityRow | undefined;
    if (!activity || (request.query.board && library.get(activity.id)?.archived_at)) {
      response.status(404).json({ error: "activity_not_found" });
      return;
    }
    // Read board visibility, session and results together. A new round must
    // never briefly show answers fetched for the previous one.
    const respond = (values: {
      joinedCount: number; respondedCount: number; rawResponseCount: number;
      options?: Array<{ id: string; text: string; correct: boolean; count: number; percentage: number }>;
      frequencies?: Array<{ text: string; count: number }>; entries?: unknown;
    }) => {
      if (request.query.board !== "1") return response.json(values);
      const current = presentActivity(activity);
      const session = liveSession?.activityId === activity.id && liveSession.expiresAt > new Date().toISOString() ? liveSession : undefined;
      const revealed = current.boardVisibility === "revealed";
      return response.json({
        activity: { ...current, options: current.options?.map(({ id, text }) => ({ id, text })) },
        session,
        results: {
          joinedCount: values.joinedCount, respondedCount: values.respondedCount, rawResponseCount: values.rawResponseCount,
          frequencies: revealed ? values.frequencies : undefined,
          options: revealed ? values.options?.map(({ id, text, count, percentage }) => ({ id, text, count, percentage })) : undefined,
        },
      });
    };
    const requestedRound = request.query.round;
    if (requestedRound !== undefined && (typeof requestedRound !== "string" || !findRound.get(activity.id, requestedRound))) {
      response.status(404).json({ error: "session_record_not_found" });
      return;
    }
    const lastRound = latestRound.get(activity.id) as { id: string } | undefined;
    const roundId = requestedRound ?? lastRound?.id ?? "original";
    const joined = database
      .prepare(`
        SELECT COUNT(*) AS count
        FROM participants p
        JOIN live_sessions s ON s.id = p.live_session_id
        WHERE s.activity_id = ? AND s.round_id = ?
      `)
      .get(activity.id, roundId) as { count: number };
    if (activity.type === "mcq") {
      const options = database
        .prepare("SELECT id, text, correct FROM mcq_options WHERE activity_id = ? ORDER BY position")
        .all(activity.id) as Array<{ id: string; text: string; correct: number }>;
      const mcqResponses = database
        .prepare(`
          SELECT r.selected_option_ids, r.correct FROM mcq_responses r
          JOIN participants p ON p.id = r.participant_id
          JOIN live_sessions s ON s.id = p.live_session_id
          WHERE s.activity_id = ? AND s.round_id = ?
        `)
        .all(activity.id, roundId) as Array<{ selected_option_ids: string; correct: number | null }>;
      const optionCounts = new Map(options.map((option) => [option.id, 0]));
      for (const mcqResponse of mcqResponses) {
        for (const optionId of JSON.parse(mcqResponse.selected_option_ids) as string[]) {
          optionCounts.set(optionId, (optionCounts.get(optionId) ?? 0) + 1);
        }
      }
      const scored = options.some((option) => option.correct === 1);
      respond({
        joinedCount: joined.count,
        respondedCount: mcqResponses.length,
        rawResponseCount: mcqResponses.length,
        options: options.map((option) => ({
          id: option.id,
          text: option.text,
          correct: option.correct === 1,
          count: optionCounts.get(option.id) ?? 0,
          percentage:
            mcqResponses.length === 0
              ? 0
              : Math.round(((optionCounts.get(option.id) ?? 0) / mcqResponses.length) * 1000) / 10,
        })),
        ...(scored
          ? {
              correctCount: mcqResponses.filter((item) => item.correct === 1).length,
              incorrectCount: mcqResponses.filter((item) => item.correct === 0).length,
            }
          : {}),
      });
      return;
    }

    const rows = database
      .prepare(`
        SELECT r.id, r.participant_id, r.text, r.normalized_text, r.hidden, r.created_at
        FROM brainstorm_responses r
        JOIN participants p ON p.id = r.participant_id
        JOIN live_sessions s ON s.id = p.live_session_id
        WHERE s.activity_id = ? AND s.round_id = ?
        ORDER BY r.created_at ASC, r.id ASC
      `)
      .all(activity.id, roundId) as Array<{
      id: string;
      participant_id: string;
      text: string;
      normalized_text: string;
      hidden: number;
      created_at: string;
    }>;
    const visibleRows = rows.filter((row) => row.hidden === 0);
    const frequencies = new Map<string, { text: string; count: number }>();
    for (const row of visibleRows) {
      const current = frequencies.get(row.normalized_text);
      if (current) current.count += 1;
      else frequencies.set(row.normalized_text, { text: row.text, count: 1 });
    }
    const respondedCount = new Set(rows.map((row) => row.participant_id)).size;
    respond({
      joinedCount: joined.count,
      respondedCount,
      rawResponseCount: rows.length,
      entries: rows.map((row) => ({
        id: row.id,
        text: row.text,
        hidden: row.hidden === 1,
        createdAt: row.created_at,
      })),
      frequencies: [...frequencies.values()].sort(
        (left, right) => right.count - left.count || left.text.localeCompare(right.text),
      ),
    });
  });

  return app;
}
