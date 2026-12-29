import { randomUUID } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { expect, test } from "vitest";
import { startClassroom } from "../server/classroom.js";

test("a lesson rotates invitations on one connection and End session closes it", async () => {
  const dir = await mkdtemp(join(tmpdir(), "pinboard-switch-"));
  const secret = randomUUID();
  const base = "https://classroom.example.invalid";
  let connected = false, starts = 0, stops = 0;
  let reachable = true;
  let pending: (() => Promise<boolean>) | undefined;
  const room = await startClassroom({
    databasePath: join(dir, "lesson.sqlite"), clientDir: resolve("dist/client"),
    practice: false, desktopSecret: secret,
    makeRelay: () => ({
      async start() { starts++; connected = true; return base; },
      async verifySwitch() { return pending ? pending() : reachable; },
      bindSession: address => connected && address === base,
      async stop() { if (connected) stops++; connected = false; },
    }),
  });
  async function request(origin: string, path: string, method = "GET", status = 200, body?: object, capability?: string) {
    const response = await fetch(origin + "/api/" + path, {
      method, body: body && JSON.stringify(body),
      headers: {
        "content-type": "application/json",
        ...(origin === room.teacherOrigin && { "X-PinBoard-Desktop": secret }),
        ...(capability && { authorization: "Bearer " + capability }),
      },
    });
    expect(response.status).toBe(status);
    return status === 204 ? undefined : response.json();
  }
  const teacher = (path: string, method?: string, status?: number, body?: object) =>
    request(room.teacherOrigin, path, method, status, body);
  const student = (token: string, action: string, status: number, body: object, capability?: string) =>
    request(room.participantOrigin, "sessions/" + token + "/" + action, "POST", status, body, capability);
  const follow = (pass: string, status = 200) => request(room.participantOrigin, "lesson", "POST", status, {}, pass);
  try {
    const activity = async (title: string, identityMode = "anonymous") => "activities/" + (await teacher("activities", "POST", 201, {
      title, prompt: title, type: "brainstorm", identityMode, entryLimit: 2, maxEntryLength: 30,
    })).id;
    const first = await activity("First");
    const second = await activity("Second");
    await teacher(first + "/state", "PATCH", 200, { state: "open" });
    const { publicBaseUrl } = await teacher("relay/start", "POST", 200, {});
    const original = await teacher(first + "/sessions", "POST", 201, { publicBaseUrl, newRound: true });
    const { capability, lessonPass } = await student(original.joinToken, "join", 201, {});
    expect(lessonPass).toMatch(/^[\w-]{43}$/);
    expect((await follow(lessonPass)).capability).toBe(capability);
    await follow(original.joinToken, 404);
    await follow(capability, 404);
    await student(original.joinToken, "brainstorm", 201, { text: "Apple" }, capability);

    const replacement = { publicBaseUrl, replaceJoinToken: original.joinToken, newRound: true };
    reachable = false;
    await teacher(second + "/sessions", "POST", 503, replacement);
    expect((await teacher("relay/session")).joinToken).toBe(original.joinToken);
    expect((await follow(lessonPass)).joinToken).toBe(original.joinToken);
    expect((await teacher(second)).state).toBe("draft");
    expect([starts, stops]).toEqual([1, 0]);
    reachable = true;
    const next = await teacher(second + "/sessions", "POST", 201, replacement);
    expect(next.joinUrl).toBe(base + "/join/" + next.joinToken);
    expect(next.qrDataUrl).not.toBe(original.qrDataUrl);
    expect(next.joinToken).not.toBe(original.joinToken);
    await student(original.joinToken, "join", 404, {});
    await request(room.participantOrigin, "sessions/" + original.joinToken, "GET", 404, undefined, capability);
    await student(original.joinToken, "brainstorm", 401, { text: "Late" }, capability);
    await student(next.joinToken, "brainstorm", 401, { text: "Old participant" }, capability);
    const joined = await follow(lessonPass);
    expect(joined.joinToken).toBe(next.joinToken);
    expect(joined.capability).not.toBe(capability);
    expect((await follow(lessonPass)).capability).toBe(joined.capability);
    expect((await teacher(second + "/results")).joinedCount).toBe(1);
    await student(next.joinToken, "brainstorm", 401, { text: "Wrong credential" }, lessonPass);
    await student(next.joinToken, "brainstorm", 201, { text: "Pear" }, joined.capability);
    expect((await teacher(first + "/results")).frequencies).toEqual([{ text: "Apple", count: 1 }]);
    expect((await teacher(second + "/results")).frequencies).toEqual([{ text: "Pear", count: 1 }]);

    // Stale windows must not close a newer class or repoint it at another origin.
    await teacher(first + "/sessions", "POST", 409, replacement);
    await teacher("relay/stop", "POST", 409, { joinToken: original.joinToken });
    await teacher(first + "/sessions", "POST", 409, {
      ...replacement, replaceJoinToken: next.joinToken, publicBaseUrl: "https://other.example.invalid",
    });
    await teacher(first + "/sessions", "POST", 404, {
      publicBaseUrl, replaceJoinToken: next.joinToken, roundId: randomUUID(),
    });
    expect((await teacher("relay/session")).joinToken).toBe(next.joinToken);
    const resumed = await teacher(first + "/sessions", "POST", 201, {
      publicBaseUrl, replaceJoinToken: next.joinToken, roundId: original.roundId,
    });
    const returning = await follow(lessonPass);
    expect(returning.capability).not.toBe(capability);
    expect(await teacher(first + "/results")).toMatchObject({ joinedCount: 1, rawResponseCount: 1 });
    const own = await request(room.participantOrigin, "sessions/" + resumed.joinToken + "/me", "GET", 200, undefined, returning.capability);
    expect(own.brainstormEntries).toMatchObject([{ text: "Apple" }]);
    await student(resumed.joinToken, "brainstorm", 401, { text: "Replay" }, capability);
    await student(next.joinToken, "join", 404, {});
    const fresh = await teacher(first + "/sessions", "POST", 201, {
      ...replacement, replaceJoinToken: resumed.joinToken,
    });
    expect((await teacher(first + "/results")).rawResponseCount).toBe(0);
    expect((await follow(lessonPass)).joinToken).toBe(fresh.joinToken);
    expect((await teacher(first + "/results")).joinedCount).toBe(1);
    await student(resumed.joinToken, "join", 404, {});
    expect([starts, stops]).toEqual([1, 0]);
    // Ending the lesson while the link is being checked must win the race.
    const started = Promise.withResolvers<void>();
    const check = Promise.withResolvers<boolean>();
    pending = () => { started.resolve(); return check.promise; };
    const changing = teacher(second + "/sessions", "POST", 409, { ...replacement, replaceJoinToken: fresh.joinToken });
    await started.promise;
    await teacher("relay/stop", "POST", 204, { joinToken: fresh.joinToken });
    check.resolve(true);
    await changing;
    await teacher("relay/session", "GET", 204);
    await follow(lessonPass, 404);
    await student(fresh.joinToken, "join", 404, {});
    await teacher(second + "/sessions", "POST", 409, { ...replacement, replaceJoinToken: fresh.joinToken });
    expect([starts, stops]).toEqual([1, 1]);
    await teacher("relay/start", "POST", 200, {});
    const restarted = await teacher(first + "/sessions", "POST", 201, { publicBaseUrl, newRound: true });
    await follow(lessonPass, 404);
    expect((await teacher(first + "/results")).joinedCount).toBe(0);
    const freshPass = (await student(restarted.joinToken, "join", 201, {})).lessonPass;
    const named = await activity("Named", "nickname");
    pending = undefined;
    const ask = await teacher(named + "/sessions", "POST", 201, {
      publicBaseUrl, replaceJoinToken: restarted.joinToken, newRound: true,
    });
    expect((await follow(freshPass)).capability).toBeUndefined();
    await student(ask.joinToken, "join", 400, {}, freshPass);
    await student(ask.joinToken, "join", 201, { nickname: "Blue" }, freshPass);
    const anonymous = await teacher(first + "/sessions", "POST", 201, {
      publicBaseUrl, replaceJoinToken: ask.joinToken, newRound: true,
    });
    const snapshot = await follow(freshPass);
    expect(snapshot.joinToken).toBe(anonymous.joinToken);
    expect(JSON.stringify(snapshot)).not.toContain("Blue");
    const db = new DatabaseSync(join(dir, "lesson.sqlite"));
    try {
      const rows = db.prepare("SELECT nickname FROM participants ORDER BY rowid DESC LIMIT 2").all();
      expect(rows).toEqual([{ nickname: null }, { nickname: "Blue" }]);
      db.prepare("UPDATE live_sessions SET expires_at = ? WHERE stopped_at IS NULL").run(new Date(0).toISOString());
      await follow(freshPass, 404);
    } finally { db.close(); }
  } finally {
    await room.stop();
    await rm(dir, { recursive: true, force: true });
  }
});
