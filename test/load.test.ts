import { mkdtemp, rm } from "node:fs/promises";
import type { Server } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, expect, test } from "vitest";
import type { Express } from "express";
import { createParticipantApp } from "../server/participant-app.js";
import { createTeacherApp } from "../server/teacher-app.js";
import { Lesson } from "../server/lesson.js";

const servers: Server[] = [];
let tempDir = "";

afterEach(async () => {
  await Promise.all(
    servers.splice(0).map(
      (server) =>
        new Promise<void>((resolve) => {
          server.close(() => resolve());
          server.closeAllConnections();
        }),
    ),
  );
  if (tempDir) await rm(tempDir, { recursive: true });
});

async function start(app: Express) {
  const server = await new Promise<Server>((resolve, reject) => {
    const listening = app.listen(0, "127.0.0.1", (error?: Error) =>
      error ? reject(error) : resolve(listening),
    );
  });
  servers.push(server);
  const address = server.address();
  if (!address || typeof address === "string") throw new Error("No test port");
  return `http://127.0.0.1:${address.port}`;
}

test("fifty concurrent participants commit every response with sub-second local p95", async () => {
  tempDir = await mkdtemp(join(tmpdir(), "sharedboard-load-"));
  const databasePath = join(tempDir, "db.sqlite");
  const lesson = new Lesson();
  const participantUrl = await start(createParticipantApp({ databasePath, lesson }));
  const teacherUrl = await start(createTeacherApp({
    databasePath, lesson, practice: true, participantOrigin: participantUrl,
    relay: { start: async () => participantUrl, stop: async () => {} },
  }));
  const activity = await fetch(`${teacherUrl}/api/activities`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      type: "brainstorm",
      title: "Load check",
      prompt: "One idea",
      identityMode: "anonymous",
      entryLimit: 1,
      maxEntryLength: 40,
    }),
  }).then((response) => response.json());
  await fetch(`${teacherUrl}/api/activities/${activity.id}/state`, {
    method: "PATCH",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ state: "open" }),
  });
  const live = await fetch(`${teacherUrl}/api/activities/${activity.id}/sessions`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ publicBaseUrl: participantUrl }),
  }).then((response) => response.json());

  const participants = await Promise.all(
    Array.from({ length: 50 }, async () => {
      const response = await fetch(`${participantUrl}/api/sessions/${live.joinToken}/join`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: "{}",
      });
      expect(response.status).toBe(201);
      return response.json() as Promise<{ capability: string; lessonPass: string }>;
    }),
  );
  const latencies = await Promise.all(
    participants.map(async (participant, index) => {
      const startedAt = performance.now();
      const response = await fetch(`${participantUrl}/api/sessions/${live.joinToken}/brainstorm`, {
        method: "POST",
        headers: {
          authorization: `Bearer ${participant.capability}`,
          "content-type": "application/json",
        },
        body: JSON.stringify({ text: `Idea ${index + 1}` }),
      });
      expect(response.status).toBe(201);
      return performance.now() - startedAt;
    }),
  );

  const results = await fetch(`${teacherUrl}/api/activities/${activity.id}/results`).then((response) =>
    response.json(),
  );
  expect(results).toMatchObject({ joinedCount: 50, respondedCount: 50, rawResponseCount: 50 });
  const sorted = [...latencies].sort((left, right) => left - right);
  const p95 = sorted[Math.ceil(sorted.length * 0.95) - 1];
  console.info(`PinBoard local load: 50 participants, 0 lost, p95 ${p95.toFixed(1)} ms`);
  expect(p95).toBeLessThanOrEqual(1000);

  const next = await fetch(`${teacherUrl}/api/activities/${activity.id}/sessions`, {
    method: "POST", headers: { "content-type": "application/json" },
    body: JSON.stringify({ publicBaseUrl: participantUrl, replaceJoinToken: live.joinToken, newRound: true }),
  }).then(response => response.json());
  const started = performance.now();
  const followed = await Promise.all(participants.map(async ({ lessonPass }) => {
    // A duplicated tab or a lost response must not add another student.
    const [a, b] = await Promise.all([1, 2].map(async () => {
      const result = await fetch(participantUrl + "/api/lesson", {
        method: "POST", headers: { authorization: "Bearer " + lessonPass },
      });
      expect(result.status).toBe(200);
      return result.json();
    }));
    expect(a.joinToken).toBe(next.joinToken);
    expect(a.capability).toBe(b.capability);
    return a.capability;
  }));
  expect(new Set(followed).size).toBe(50);
  const after = await fetch(`${teacherUrl}/api/activities/${activity.id}/results`).then(response => response.json());
  expect(after).toMatchObject({ joinedCount: 50, respondedCount: 0, rawResponseCount: 0 });
  console.info(`50 students followed with 100 simultaneous checks in ${(performance.now() - started).toFixed(1)} ms`);
});
