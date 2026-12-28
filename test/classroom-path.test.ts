import { mkdtemp, rm } from "node:fs/promises";
import type { Server } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, test } from "vitest";
import type { Express } from "express";
import { createParticipantApp } from "../server/participant-app.js";
import { createTeacherApp } from "../server/teacher-app.js";

const servers: Server[] = [];
const tempDirs: string[] = [];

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
  await Promise.all(tempDirs.splice(0).map((dir) => rm(dir, { recursive: true })));
});

async function start(app: Express) {
  const server = await new Promise<Server>((resolve, reject) => {
    const listeningServer = app.listen(0, "127.0.0.1", (error?: Error) => {
      if (error) reject(error);
      else resolve(listeningServer);
    });
  });
  servers.push(server);
  const address = server.address();
  if (!address || typeof address === "string") throw new Error("No test port");
  return `http://127.0.0.1:${address.port}`;
}

describe("Brainstorming classroom path", () => {
  test("a participant joins, submits, recovers only their response, and the teacher sees the aggregate", async () => {
    const dir = await mkdtemp(join(tmpdir(), "sharedboard-classroom-"));
    tempDirs.push(dir);
    const databasePath = join(dir, "sharedboard.sqlite");
    const teacherUrl = await start(createTeacherApp({ databasePath }));
    const participantUrl = await start(createParticipantApp({ databasePath }));

    const activity = await fetch(`${teacherUrl}/api/activities`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        type: "brainstorm",
        title: "Focus fuel",
        prompt: "Which habits help you focus?",
        identityMode: "anonymous",
        entryLimit: 3,
        maxEntryLength: 40,
      }),
    }).then((response) => response.json());

    const opened = await fetch(`${teacherUrl}/api/activities/${activity.id}/state`, {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ state: "open" }),
    });
    expect(opened.status).toBe(200);

    const liveSession = await fetch(`${teacherUrl}/api/activities/${activity.id}/sessions`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ publicBaseUrl: participantUrl }),
    }).then((response) => response.json());
    expect(liveSession.joinUrl).toMatch(/^http:\/\/127\.0\.0\.1:\d+\/join\//);
    expect(liveSession.qrDataUrl).toMatch(/^data:image\/png;base64,/);

    const joined = await fetch(`${participantUrl}/api/sessions/${liveSession.joinToken}/join`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({}),
    });
    expect(joined.status).toBe(201);
    const participant = await joined.json();
    expect(participant).toMatchObject({
      activity: { title: "Focus fuel", identityMode: "anonymous" },
    });
    expect(participant.capability).toMatch(/^[A-Za-z0-9_-]{32,}$/);

    const submitted = await fetch(
      `${participantUrl}/api/sessions/${liveSession.joinToken}/brainstorm`,
      {
        method: "POST",
        headers: {
          authorization: `Bearer ${participant.capability}`,
          "content-type": "application/json",
        },
        body: JSON.stringify({ text: "  Quiet music  " }),
      },
    );
    expect(submitted.status).toBe(201);
    await expect(submitted.json()).resolves.toMatchObject({ text: "Quiet music" });

    const ownResponse = await fetch(
      `${participantUrl}/api/sessions/${liveSession.joinToken}/me`,
      { headers: { authorization: `Bearer ${participant.capability}` } },
    ).then((response) => response.json());
    expect(ownResponse).toEqual({ brainstormEntries: [expect.objectContaining({ text: "Quiet music" })] });
    expect(ownResponse).not.toHaveProperty("results");

    const teacherResults = await fetch(`${teacherUrl}/api/activities/${activity.id}/results`).then(
      (response) => response.json(),
    );
    expect(teacherResults).toMatchObject({
      joinedCount: 1,
      respondedCount: 1,
      rawResponseCount: 1,
      frequencies: [{ text: "Quiet music", count: 1 }],
    });

    const publicTeacherRoute = await fetch(`${participantUrl}/api/activities`);
    expect(publicTeacherRoute.status).toBe(404);
  });
});

describe("Multiple Choice classroom path", () => {
  test("only a participant's final multi-select answer counts and exact matches are scored", async () => {
    const dir = await mkdtemp(join(tmpdir(), "sharedboard-mcq-"));
    tempDirs.push(dir);
    const databasePath = join(dir, "sharedboard.sqlite");
    const teacherUrl = await start(createTeacherApp({ databasePath }));
    const participantUrl = await start(createParticipantApp({ databasePath }));

    const activity = await fetch(`${teacherUrl}/api/activities`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        type: "mcq",
        title: "Select renewable sources",
        prompt: "Choose every renewable energy source.",
        identityMode: "nickname",
        selectionMode: "multiple",
        options: [
          { text: "Solar", correct: true },
          { text: "Coal", correct: false },
          { text: "Wind", correct: true },
        ],
      }),
    }).then((response) => response.json());
    await fetch(`${teacherUrl}/api/activities/${activity.id}/state`, {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ state: "open" }),
    });
    const liveSession = await fetch(`${teacherUrl}/api/activities/${activity.id}/sessions`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ publicBaseUrl: participantUrl }),
    }).then((response) => response.json());
    const joined = await fetch(`${participantUrl}/api/sessions/${liveSession.joinToken}/join`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ nickname: "River" }),
    }).then((response) => response.json());
    expect(joined.activity.options).toEqual([
      expect.objectContaining({ text: "Solar" }),
      expect.objectContaining({ text: "Coal" }),
      expect.objectContaining({ text: "Wind" }),
    ]);
    expect(joined.activity.options[0]).not.toHaveProperty("correct");

    const optionIds = Object.fromEntries(
      joined.activity.options.map((option: { id: string; text: string }) => [option.text, option.id]),
    );
    const submit = (selection: string[]) =>
      fetch(`${participantUrl}/api/sessions/${liveSession.joinToken}/mcq`, {
        method: "PUT",
        headers: {
          authorization: `Bearer ${joined.capability}`,
          "content-type": "application/json",
        },
        body: JSON.stringify({ optionIds: selection }),
      });

    expect((await submit([optionIds.Solar])).status).toBe(200);
    expect((await submit([optionIds.Solar, optionIds.Wind])).status).toBe(200);

    const own = await fetch(`${participantUrl}/api/sessions/${liveSession.joinToken}/me`, {
      headers: { authorization: `Bearer ${joined.capability}` },
    }).then((response) => response.json());
    expect(own.mcqSelection).toEqual([optionIds.Solar, optionIds.Wind]);

    const results = await fetch(`${teacherUrl}/api/activities/${activity.id}/results`).then(
      (response) => response.json(),
    );
    expect(results).toMatchObject({
      joinedCount: 1,
      respondedCount: 1,
      rawResponseCount: 1,
      correctCount: 1,
      incorrectCount: 0,
    });
    expect(results.options).toEqual([
      expect.objectContaining({ id: optionIds.Solar, count: 1 }),
      expect.objectContaining({ id: optionIds.Coal, count: 0 }),
      expect.objectContaining({ id: optionIds.Wind, count: 1 }),
    ]);

    const boardPath = teacherUrl + "/api/activities/" + activity.id;
    const board = () => fetch(boardPath + "/results?board=1").then(response => response.json());
    const hidden = await board();
    expect(hidden.activity.options[0]).not.toHaveProperty("correct");
    expect(hidden.results).not.toHaveProperty("options");
    expect(hidden.results).not.toHaveProperty("correctCount");
    await fetch(boardPath + "/board", {
      method: "PATCH", headers: { "content-type": "application/json" }, body: JSON.stringify({ visibility: "revealed" }),
    });
    const shown = await board();
    expect(shown.results.options[0]).toMatchObject({ text: "Solar", count: 1 });
    expect(shown.results.options[0]).not.toHaveProperty("correct");

    // A title-only edit used to recreate every option, disconnecting saved votes.
    const edit = (body: object) => fetch(`${teacherUrl}/api/activities/${activity.id}`, {
      method: "PATCH", headers: { "content-type": "application/json" }, body: JSON.stringify(body),
    });
    const renamed = await edit({ title: "Energy sources", options: activity.options });
    expect(renamed.status).toBe(200);
    expect(await renamed.json()).toMatchObject({ options: activity.options, hasVotes: true });
    expect((await edit({ selectionMode: "single" })).status).toBe(409);
    expect((await edit({ options: activity.options.slice(0, 2) })).status).toBe(409);
    const savedResults = await fetch(`${teacherUrl}/api/activities/${activity.id}/results`).then(r => r.json());
    expect(savedResults).toEqual(results);

    const copy = await fetch(`${teacherUrl}/api/activities/${activity.id}/duplicate`, { method: "POST" }).then(r => r.json());
    expect(copy.options.map((option: {text: string}) => option.text)).toEqual(["Solar", "Coal", "Wind"]);
    expect(copy.options[0].id).not.toEqual(optionIds.Solar);
    expect(copy.hasVotes).toBe(false);
    const updateCopy = (body: object) => fetch(`${teacherUrl}/api/activities/${copy.id}`, {
      method: "PATCH", headers: { "content-type": "application/json" }, body: JSON.stringify(body),
    });
    expect((await updateCopy({ selectionMode: "single" })).status).toBe(400);
    expect((await updateCopy({ selectionMode: "single", options: copy.options.slice(0, 2) })).status).toBe(200);

    await fetch(`${teacherUrl}/api/activities/${activity.id}/state`, {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ state: "closed" }),
    });
    expect((await submit([optionIds.Coal])).status).toBe(409);
  });
});

describe("Teacher controls", () => {
  test("the teacher edits, duplicates, moderates, reveals, stops, and deletes without exposing controls publicly", async () => {
    const dir = await mkdtemp(join(tmpdir(), "sharedboard-controls-"));
    tempDirs.push(dir);
    const databasePath = join(dir, "sharedboard.sqlite");
    const teacherUrl = await start(createTeacherApp({ databasePath }));
    const participantUrl = await start(createParticipantApp({ databasePath }));
    const activity = await fetch(`${teacherUrl}/api/activities`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        type: "brainstorm",
        title: "Draft title",
        prompt: "One helpful habit",
        identityMode: "anonymous",
        entryLimit: 2,
        maxEntryLength: 50,
      }),
    }).then((response) => response.json());

    const edited = await fetch(`${teacherUrl}/api/activities/${activity.id}`, {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ title: "Helpful habits", entryLimit: 3 }),
    }).then((response) => response.json());
    expect(edited).toMatchObject({ title: "Helpful habits", entryLimit: 3 });

    const duplicate = await fetch(`${teacherUrl}/api/activities/${activity.id}/duplicate`, {
      method: "POST",
    }).then((response) => response.json());
    expect(duplicate).toMatchObject({ title: "Helpful habits (copy)", state: "draft" });

    await fetch(`${teacherUrl}/api/activities/${activity.id}/state`, {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ state: "open" }),
    });
    const liveSession = await fetch(`${teacherUrl}/api/activities/${activity.id}/sessions`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ publicBaseUrl: participantUrl }),
    }).then((response) => response.json());
    const participant = await fetch(`${participantUrl}/api/sessions/${liveSession.joinToken}/join`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: "{}",
    }).then((response) => response.json());
    const entry = await fetch(`${participantUrl}/api/sessions/${liveSession.joinToken}/brainstorm`, {
      method: "POST",
      headers: {
        authorization: `Bearer ${participant.capability}`,
        "content-type": "application/json",
      },
      body: JSON.stringify({ text: "Movement" }),
    }).then((response) => response.json());

    const hidden = await fetch(
      `${teacherUrl}/api/activities/${activity.id}/responses/${entry.id}/moderation`,
      {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ hidden: true }),
      },
    );
    expect(hidden.status).toBe(200);
    const hiddenResults = await fetch(`${teacherUrl}/api/activities/${activity.id}/results`).then(
      (response) => response.json(),
    );
    expect(hiddenResults.frequencies).toEqual([]);
    expect(hiddenResults.entries).toEqual([expect.objectContaining({ hidden: true })]);

    const revealed = await fetch(`${teacherUrl}/api/activities/${activity.id}/board`, {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ visibility: "revealed" }),
    }).then((response) => response.json());
    expect(revealed.boardVisibility).toBe("revealed");

    const stopped = await fetch(`${teacherUrl}/api/sessions/${liveSession.joinToken}/stop`, {
      method: "POST",
    });
    expect(stopped.status).toBe(204);
    expect(
      (
        await fetch(`${participantUrl}/api/sessions/${liveSession.joinToken}/me`, {
          headers: { authorization: `Bearer ${participant.capability}` },
        })
      ).status,
    ).toBe(401);

    const deleted = await fetch(`${teacherUrl}/api/activities/${duplicate.id}?confirm=true`, {
      method: "DELETE",
    });
    expect(deleted.status).toBe(204);
    const library = await fetch(`${teacherUrl}/api/activities`).then((response) => response.json());
    expect(library.map((item: { id: string }) => item.id)).toEqual([activity.id]);
  });
});

test("a fresh session starts empty while an older session can be reviewed and resumed", async () => {
  const dir = await mkdtemp(join(tmpdir(), "sharedboard-rounds-"));
  tempDirs.push(dir);
  const databasePath = join(dir, "sharedboard.sqlite");
  const teacher = await start(createTeacherApp({ databasePath }));
  const student = await start(createParticipantApp({ databasePath }));

  async function request(path: string, status: number, method = "GET", body?: unknown, capability?: string) {
    const response = await fetch(path, {
      method,
      headers: { "content-type": "application/json", ...(capability && { authorization: "Bearer " + capability }) },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    expect(response.status).toBe(status);
    return status === 204 ? undefined : response.json();
  }

  const activity = await request(teacher + "/api/activities", 201, "POST", {
    type: "brainstorm", title: "Fruit ideas", prompt: "Which fruit?", identityMode: "anonymous",
    entryLimit: 3, maxEntryLength: 40,
  });
  const activityPath = teacher + "/api/activities/" + activity.id;
  const openRound = (round: { newRound?: boolean; roundId?: string } = {}) =>
    request(activityPath + "/sessions", 201, "POST", { publicBaseUrl: student, ...round });
  async function submit(token: string, text: string) {
    const path = student + "/api/sessions/" + token;
    const joined = await request(path + "/join", 201, "POST", {});
    await request(path + "/brainstorm", 201, "POST", { text }, joined.capability);
  }
  const results = (round?: string) => request(activityPath + "/results" + (round ? "?round=" + round : ""), 200);

  await request(activityPath + "/state", 200, "PATCH", { state: "open" });
  const original = await openRound();
  await submit(original.joinToken, "Mango");
  await request(activityPath + "/board", 200, "PATCH", { visibility: "revealed" });
  const fresh = await openRound({ newRound: true });
  expect(fresh.roundId).not.toBe(original.roundId);
  expect(await results()).toMatchObject({ joinedCount: 0, rawResponseCount: 0 });
  const activities = await request(teacher + "/api/activities", 200);
  expect(activities[0].boardVisibility).toBe("hidden");
  await request(student + "/api/sessions/" + original.joinToken, 404);

  await submit(fresh.joinToken, "Pear");
  expect((await results()).frequencies).toEqual([{ text: "Pear", count: 1 }]);
  expect((await results(original.roundId)).frequencies).toEqual([{ text: "Mango", count: 1 }]);

  const resumed = await openRound({ roundId: original.roundId });
  expect(resumed.joinToken).not.toBe(original.joinToken);
  await submit(resumed.joinToken, "Apple");
  expect(await results()).toMatchObject({
    joinedCount: 2, rawResponseCount: 2,
    frequencies: [{ text: "Apple", count: 1 }, { text: "Mango", count: 1 }],
  });
  expect((await results(fresh.roundId)).frequencies).toEqual([{ text: "Pear", count: 1 }]);
  expect((await request(activityPath + "/sessions", 200)).map((record: { id: string }) => record.id))
    .toEqual([original.roundId, fresh.roundId]);
});
