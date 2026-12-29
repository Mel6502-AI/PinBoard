import { randomUUID } from "node:crypto";
import express from "express";
import { z } from "zod";
import { openDatabase } from "./database.js";
import { createSecret, hashSecret, readBearer } from "./security.js";
import { Lesson, type Member } from "./lesson.js";

type SessionContext = {
  session_id: string;
  activity_id: string;
  expires_at: string;
  stopped_at: string | null;
  type: "brainstorm" | "mcq";
  title: string;
  prompt: string;
  identity_mode: "anonymous" | "nickname";
  state: "draft" | "open" | "closed";
  entry_limit: number | null;
  max_entry_length: number | null;
  selection_mode: "single" | "multiple" | null;
};

type ParticipantContext = SessionContext & {
  participant_id: string;
};

function presentActivity(
  context: SessionContext,
  options: Array<{ id: string; text: string }> = [],
) {
  return {
    id: context.activity_id,
    type: context.type,
    title: context.title,
    prompt: context.prompt,
    identityMode: context.identity_mode,
    state: context.state,
    entryLimit: context.entry_limit,
    maxEntryLength: context.max_entry_length,
    selectionMode: context.selection_mode,
    ...(context.type === "mcq" ? { options } : {}),
  };
}

export function createParticipantApp({ databasePath, lesson = new Lesson() }: { databasePath: string; lesson?: Lesson }) {
  const database = openDatabase(databasePath);
  const app = express();
  const rateWindows = new Map<string, { startedAt: number; count: number }>();
  let nextRateCleanup = 0;
  app.disable("x-powered-by");
  app.use((request, response, next) => {
    if (!request.path.startsWith("/api/")) { next(); return; }
    response.set("Cache-Control", "no-store");
    const origin = request.get("origin");
    if (origin) {
      try {
        if (new URL(origin).host !== request.get("host")) {
          response.status(403).json({ error: "origin_not_allowed" });
          return;
        }
      } catch {
        response.status(403).json({ error: "origin_not_allowed" });
        return;
      }
    }
    const bearer = readBearer(request.headers.authorization);
    const clientAddress = String(request.get("cf-connecting-ip") ?? request.socket.remoteAddress ?? "unknown");
    const rateKey = bearer ? `cap:${hashSecret(bearer)}` : `ip:${clientAddress}`;
    const now = Date.now();
    if (now >= nextRateCleanup) {
      for (const [key, window] of rateWindows) {
        if (now - window.startedAt >= 60_000) rateWindows.delete(key);
      }
      nextRateCleanup = now + 60_000;
    }
    const current = rateWindows.get(rateKey);
    const windowState = !current || now - current.startedAt >= 60_000
      ? { startedAt: now, count: 1 }
      : { ...current, count: current.count + 1 };
    rateWindows.set(rateKey, windowState);
    if (windowState.count > (bearer ? 60 : 180)) {
      response.set("retry-after", "60").status(429).json({ error: "rate_limited" });
      return;
    }
    next();
  });
  app.use(express.json({ limit: "16kb" }));

  function findSession(joinToken: string) {
    return database
      .prepare(`
        SELECT s.id AS session_id, s.activity_id, s.expires_at, s.stopped_at,
               a.type, a.title, a.prompt, a.identity_mode, a.state,
               a.entry_limit, a.max_entry_length, a.selection_mode
        FROM live_sessions s
        JOIN activities a ON a.id = s.activity_id
        WHERE s.join_token_hash = ?
      `)
      .get(hashSecret(joinToken)) as SessionContext | undefined;
  }

  function activeSession(joinToken: string) {
    const context = findSession(joinToken);
    if (!context || context.stopped_at || context.expires_at <= new Date().toISOString()) return null;
    return context;
  }

  function participantContext(joinToken: string, authorization: string | undefined) {
    const capability = readBearer(authorization);
    const session = activeSession(joinToken);
    if (!capability || !session) return null;
    return database
      .prepare(`
        SELECT ? AS session_id, ? AS activity_id, ? AS expires_at, ? AS stopped_at,
               ? AS type, ? AS title, ? AS prompt, ? AS identity_mode, ? AS state,
               ? AS entry_limit, ? AS max_entry_length, ? AS selection_mode,
               p.id AS participant_id
        FROM participants p
        WHERE p.live_session_id = ? AND p.capability_hash = ?
      `)
      .get(
        session.session_id,
        session.activity_id,
        session.expires_at,
        session.stopped_at,
        session.type,
        session.title,
        session.prompt,
        session.identity_mode,
        session.state,
        session.entry_limit,
        session.max_entry_length,
        session.selection_mode,
        session.session_id,
        hashSecret(capability),
      ) as ParticipantContext | undefined;
  }

  function activityForStudent(session: SessionContext) {
    const options =
      session.type === "mcq"
        ? (database
            .prepare("SELECT id, text FROM mcq_options WHERE activity_id = ? ORDER BY position")
            .all(session.activity_id) as Array<{ id: string; text: string }>)
        : [];
    return presentActivity(session, options);
  }

  function enter(session: SessionContext, joinToken: string, member?: Member, nickname = member?.nickname): Member {
    if (member?.joinToken === joinToken) return member;
    const participants = member?.participants ?? new Map<string, string>();
    const round = [session.activity_id, lesson.session?.roundId, session.identity_mode].join(":");
    const previous = participants.get(round);
    const capability = createSecret(32);
    if (previous) {
      // Resuming a saved round restores the same vote and entry limit. Only
      // the new invitation and response capability can access it.
      database.prepare("UPDATE participants SET live_session_id = ?, capability_hash = ? WHERE id = ?")
        .run(session.session_id, hashSecret(capability), previous);
    } else {
      const id = randomUUID();
      database.prepare(`
          INSERT INTO participants (id, live_session_id, capability_hash, nickname, joined_at)
          VALUES (?, ?, ?, ?, ?)
        `).run(id, session.session_id, hashSecret(capability),
          session.identity_mode === "nickname" ? nickname ?? null : null, new Date().toISOString());
      participants.set(round, id);
    }
    const admission = { joinToken, capability, nickname, participants };
    return member ? Object.assign(member, admission) : admission;
  }

  app.get("/api/sessions/:joinToken", (request, response) => {
    const session = activeSession(request.params.joinToken);
    if (!session) {
      response.status(404).json({ error: "session_not_available" });
      return;
    }
    response.json({ activity: activityForStudent(session) });
  });

  app.post("/api/sessions/:joinToken/join", (request, response) => {
    const { joinToken } = request.params;
    const session = activeSession(joinToken);
    const pass = readBearer(request.headers.authorization);
    const member = lesson.member(pass);
    if (!session || (pass && (!member || lesson.session?.joinToken !== joinToken))) {
      response.status(404).json({ error: "session_not_available" });
      return;
    }
    if (session.state !== "open") {
      response.status(409).json({ error: "activity_not_open" });
      return;
    }
    const parsed = z.object({ nickname: z.string().trim().min(1).max(40).optional() }).safeParse(request.body);
    const nickname = session.identity_mode === "nickname" ? member?.nickname ?? parsed.data?.nickname : member?.nickname;
    if (!parsed.success || (session.identity_mode === "nickname" && !nickname)) {
      response.status(400).json({ error: "nickname_required" });
      return;
    }
    const admission = enter(session, joinToken, member, nickname);
    const lessonPass = pass ?? lesson.admit(admission);
    response.status(201).json({ capability: admission.capability, lessonPass, activity: activityForStudent(session) });
  });

  // Only a joined phone can follow. Enrol it once, on its first check of
  // this question. Sleeping phones skip missed questions without being counted.
  app.post("/api/lesson", (request, response) => {
    const member = lesson.member(readBearer(request.headers.authorization));
    const joinToken = lesson.session?.joinToken;
    const session = member && joinToken && activeSession(joinToken);
    if (!member || !joinToken || !session) {
      response.status(404).json({ error: "session_not_available" });
      return;
    }
    if (member.joinToken !== joinToken && session.state === "open" &&
        (session.identity_mode === "anonymous" || member.nickname)) {
      enter(session, joinToken, member);
    }
    response.json({
      joinToken, activity: activityForStudent(session),
      capability: member.joinToken === joinToken ? member.capability : undefined,
    });
  });

  app.get("/api/sessions/:joinToken/me", (request, response) => {
    const context = participantContext(request.params.joinToken, request.headers.authorization);
    if (!context) {
      response.status(401).json({ error: "invalid_capability" });
      return;
    }
    if (context.type === "mcq") {
      const mcqResponse = database
        .prepare("SELECT selected_option_ids FROM mcq_responses WHERE participant_id = ?")
        .get(context.participant_id) as { selected_option_ids: string } | undefined;
      response.json({ mcqSelection: mcqResponse ? JSON.parse(mcqResponse.selected_option_ids) : [] });
      return;
    }
    const entries = database.prepare(`
        SELECT id, text, created_at
        FROM brainstorm_responses
        WHERE participant_id = ?
        ORDER BY created_at ASC, id ASC
      `)
      .all(context.participant_id) as Array<{ id: string; text: string; created_at: string }>;
    response.json({
      brainstormEntries: entries.map((entry) => ({
        id: entry.id,
        text: entry.text,
        createdAt: entry.created_at,
      })),
    });
  });

  app.post("/api/sessions/:joinToken/brainstorm", (request, response) => {
    const context = participantContext(request.params.joinToken, request.headers.authorization);
    if (!context) {
      response.status(401).json({ error: "invalid_capability" });
      return;
    }
    if (context.state !== "open" || context.type !== "brainstorm") {
      response.status(409).json({ error: "activity_not_open" });
      return;
    }
    const parsed = z.object({ text: z.string().trim().min(1).max(context.max_entry_length ?? 100) }).safeParse(request.body);
    if (!parsed.success) {
      response.status(400).json({ error: "invalid_response" });
      return;
    }
    const count = database
      .prepare("SELECT COUNT(*) AS count FROM brainstorm_responses WHERE participant_id = ?")
      .get(context.participant_id) as { count: number };
    if (count.count >= (context.entry_limit ?? 1)) {
      response.status(409).json({ error: "entry_limit_reached" });
      return;
    }
    const entry = {
      id: randomUUID(),
      activityId: context.activity_id,
      participantId: context.participant_id,
      text: parsed.data.text,
      normalizedText: parsed.data.text.normalize("NFKC").toLocaleLowerCase("und"),
      createdAt: new Date().toISOString(),
    };
    database
      .prepare(`
        INSERT INTO brainstorm_responses (
          id, activity_id, participant_id, text, normalized_text, hidden, created_at
        ) VALUES (?, ?, ?, ?, ?, 0, ?)
      `)
      .run(
        entry.id,
        entry.activityId,
        entry.participantId,
        entry.text,
        entry.normalizedText,
        entry.createdAt,
      );
    response.status(201).json({ id: entry.id, text: entry.text, createdAt: entry.createdAt });
  });

  app.put("/api/sessions/:joinToken/mcq", (request, response) => {
    const context = participantContext(request.params.joinToken, request.headers.authorization);
    if (!context) {
      response.status(401).json({ error: "invalid_capability" });
      return;
    }
    if (context.state !== "open" || context.type !== "mcq") {
      response.status(409).json({ error: "activity_not_open" });
      return;
    }
    const parsed = z.object({ optionIds: z.array(z.string().uuid()).min(1).max(8) }).safeParse(request.body);
    if (!parsed.success) {
      response.status(400).json({ error: "invalid_selection" });
      return;
    }
    const selection = [...new Set(parsed.data.optionIds)];
    if (selection.length !== parsed.data.optionIds.length || (context.selection_mode === "single" && selection.length !== 1)) {
      response.status(400).json({ error: "invalid_selection" });
      return;
    }
    const options = database
      .prepare("SELECT id, correct FROM mcq_options WHERE activity_id = ? ORDER BY position")
      .all(context.activity_id) as Array<{ id: string; correct: number }>;
    const validIds = new Set(options.map((option) => option.id));
    if (selection.some((optionId) => !validIds.has(optionId))) {
      response.status(400).json({ error: "invalid_selection" });
      return;
    }
    const correctIds = options.filter((option) => option.correct === 1).map((option) => option.id).sort();
    const sortedSelection = [...selection].sort();
    const scored = correctIds.length > 0;
    const correct = scored && JSON.stringify(sortedSelection) === JSON.stringify(correctIds);
    database
      .prepare(`
        INSERT INTO mcq_responses (
          participant_id, activity_id, selected_option_ids, correct, updated_at
        ) VALUES (?, ?, ?, ?, ?)
        ON CONFLICT(participant_id) DO UPDATE SET
          selected_option_ids = excluded.selected_option_ids,
          correct = excluded.correct,
          updated_at = excluded.updated_at
      `)
      .run(
        context.participant_id,
        context.activity_id,
        JSON.stringify(selection),
        scored ? (correct ? 1 : 0) : null,
        new Date().toISOString(),
      );
    response.json({ optionIds: selection });
  });

  app.use(
    (
      error: Error & { type?: string; status?: number },
      _request: express.Request,
      response: express.Response,
      _next: express.NextFunction,
    ) => {
      if (error.type === "entity.too.large" || error.status === 413) {
        response.status(413).json({ error: "payload_too_large" });
        return;
      }
      if (error.type === "entity.parse.failed" || error.status === 400) {
        response.status(400).json({ error: "invalid_json" });
        return;
      }
      response.status(500).json({ error: "internal_error" });
    },
  );

  return app;
}
