import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Server } from "node:http";
import { afterEach, describe, expect, test } from "vitest";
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

async function startTeacherApi(databasePath: string) {
  const app = createTeacherApp({ databasePath });
  const server = await new Promise<Server>((resolve) => {
    const listeningServer = app.listen(0, "127.0.0.1", () => resolve(listeningServer));
  });
  servers.push(server);
  const address = server.address();
  if (!address || typeof address === "string") throw new Error("No test port");
  return `http://127.0.0.1:${address.port}`;
}

describe("Teacher activity library", () => {
  test("a created brainstorming activity is recovered by a restarted app", async () => {
    const dir = await mkdtemp(join(tmpdir(), "sharedboard-"));
    tempDirs.push(dir);
    const databasePath = join(dir, "sharedboard.sqlite");

    const firstBaseUrl = await startTeacherApi(databasePath);
    const createdResponse = await fetch(`${firstBaseUrl}/api/activities`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        type: "brainstorm",
        title: "What helps you focus?",
        prompt: "Add up to three short ideas.",
        identityMode: "anonymous",
        entryLimit: 3,
        maxEntryLength: 60,
      }),
    });

    expect(createdResponse.status).toBe(201);
    const created = await createdResponse.json();
    expect(created).toMatchObject({
      type: "brainstorm",
      title: "What helps you focus?",
      state: "draft",
      boardVisibility: "hidden",
    });

    const restartedBaseUrl = await startTeacherApi(databasePath);
    const listResponse = await fetch(`${restartedBaseUrl}/api/activities`);
    expect(listResponse.status).toBe(200);
    await expect(listResponse.json()).resolves.toEqual([
      expect.objectContaining({ id: created.id, title: "What helps you focus?" }),
    ]);
    const style = {
      background: "#191c26", text: "#f4f3f7", accent: "#b2c8f5",
      answers: ["#f4f3f7", "#b2c8f5", "#e9bdde"],
    };
    const saved = await fetch(`${restartedBaseUrl}/api/activities/${created.id}`, {
      method: "PATCH", headers: { "content-type": "application/json" },
      body: JSON.stringify({ boardStyle: style }),
    });
    expect(saved.status).toBe(200);
    expect(await saved.json()).toMatchObject({ boardStyle: style });
    const thirdBaseUrl = await startTeacherApi(databasePath);
    const reloaded = await fetch(`${thirdBaseUrl}/api/activities`).then((response) => response.json());
    expect(reloaded[0].boardStyle).toEqual(style);
    const duplicate = await fetch(`${thirdBaseUrl}/api/activities/${created.id}/duplicate`, { method: "POST" });
    expect(duplicate.status).toBe(201);
    expect(await duplicate.json()).toMatchObject({ boardStyle: style });
    const invalid = await fetch(`${thirdBaseUrl}/api/activities/${created.id}`, {
      method: "PATCH", headers: { "content-type": "application/json" },
      body: JSON.stringify({ boardStyle: { ...style, background: "url(https://example.com)" } }),
    });
    expect(invalid.status).toBe(400);
  });
});
