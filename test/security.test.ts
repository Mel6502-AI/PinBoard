import { mkdtemp, rm } from "node:fs/promises";
import type { Server } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, expect, test } from "vitest";
import { createParticipantApp } from "../server/participant-app.js";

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

test("the participant listener rejects cross-origin, malformed, and oversized requests with JSON errors", async () => {
  tempDir = await mkdtemp(join(tmpdir(), "sharedboard-security-"));
  const app = createParticipantApp({ databasePath: join(tempDir, "db.sqlite") });
  server = await new Promise<Server>((resolve, reject) => {
    const listening = app.listen(0, "127.0.0.1", (error?: Error) =>
      error ? reject(error) : resolve(listening),
    );
  });
  const address = server.address();
  if (!address || typeof address === "string") throw new Error("No test port");
  const baseUrl = `http://127.0.0.1:${address.port}`;

  const crossOrigin = await fetch(`${baseUrl}/api/sessions/not-a-token/join`, {
    method: "POST",
    headers: { "content-type": "application/json", origin: "https://attacker.example" },
    body: "{}",
  });
  expect(crossOrigin.status).toBe(403);
  await expect(crossOrigin.json()).resolves.toEqual({ error: "origin_not_allowed" });

  const malformed = await fetch(`${baseUrl}/api/sessions/not-a-token/join`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: "{not json",
  });
  expect(malformed.status).toBe(400);
  await expect(malformed.json()).resolves.toEqual({ error: "invalid_json" });

  const oversized = await fetch(`${baseUrl}/api/sessions/not-a-token/join`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ value: "x".repeat(20_000) }),
  });
  expect(oversized.status).toBe(413);
  await expect(oversized.json()).resolves.toEqual({ error: "payload_too_large" });
});
