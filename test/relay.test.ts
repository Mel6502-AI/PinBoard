import { mkdtemp, rm } from "node:fs/promises";
import type { Server } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, expect, test } from "vitest";
import type { Relay } from "../server/relay.js";
import { createTeacherApp } from "../server/teacher-app.js";

let server: Server | null = null;
let tempDir = "";

afterEach(async () => {
  if (server) {
    await new Promise<void>((resolve) => {
      server?.close(() => resolve());
      server?.closeAllConnections();
    });
  }
  if (tempDir) await rm(tempDir, { recursive: true });
});

test("the teacher can start and stop a replaceable public relay", async () => {
  const calls: string[] = [];
  const relay: Relay = {
    async start(localUrl) {
      calls.push(`start:${localUrl}`);
      return "https://sharedboard-example.trycloudflare.com";
    },
    async stop() {
      calls.push("stop");
    },
  };
  tempDir = await mkdtemp(join(tmpdir(), "sharedboard-relay-"));
  const app = createTeacherApp({ databasePath: join(tempDir, "db.sqlite"), relay });
  server = await new Promise<Server>((resolve, reject) => {
    const listening = app.listen(0, "127.0.0.1", (error?: Error) =>
      error ? reject(error) : resolve(listening),
    );
  });
  const address = server.address();
  if (!address || typeof address === "string") throw new Error("No test port");
  const baseUrl = `http://127.0.0.1:${address.port}`;

  const started = await fetch(`${baseUrl}/api/relay/start`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ localUrl: "http://127.0.0.1:4311" }),
  });
  expect(started.status).toBe(200);
  await expect(started.json()).resolves.toEqual({
    publicBaseUrl: "https://sharedboard-example.trycloudflare.com",
  });
  expect((await fetch(`${baseUrl}/api/relay/stop`, { method: "POST" })).status).toBe(204);
  expect(calls).toEqual(["start:http://127.0.0.1:4311", "stop"]);
});
