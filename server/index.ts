import { mkdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import express from "express";
import { createParticipantApp } from "./participant-app.js";
import { CloudflareQuickTunnel } from "./relay.js";
import { SiteRelay } from "./site-relay.js";
import { createTeacherApp } from "./teacher-app.js";

const moduleDir = dirname(fileURLToPath(import.meta.url));
const projectDir = join(moduleDir, import.meta.url.endsWith(".ts") ? ".." : "../..");
const databasePath = process.env.SHAREDBOARD_DATABASE ?? join(projectDir, "data/sharedboard.sqlite");
const clientDir = join(projectDir, "dist/client");
const teacherPort = Number(process.env.SHAREDBOARD_TEACHER_PORT ?? 4310);
const participantPort = Number(process.env.SHAREDBOARD_PARTICIPANT_PORT ?? 4311);
const participantOrigin = `http://127.0.0.1:${participantPort}`;

mkdirSync(dirname(databasePath), { recursive: true });

function serveClient(app: express.Express) {
  app.use(express.static(clientDir, { index: false, maxAge: "1h" }));
  app.all("/api/{*path}", (_request, response) => response.status(404).json({ error: "not_found" }));
  app.get("/{*path}", (_request, response) => response.sendFile(join(clientDir, "index.html")));
}

const liveKey = process.env.SHAREDBOARD_LIVE_KEY;
const relay = liveKey ? new SiteRelay(liveKey, process.env.SHAREDBOARD_LIVE_ORIGIN, participantOrigin) : new CloudflareQuickTunnel();
const teacherApp = createTeacherApp({ databasePath, relay, participantOrigin });
const participantApp = createParticipantApp({ databasePath });

serveClient(teacherApp);
serveClient(participantApp);

teacherApp.listen(teacherPort, "127.0.0.1", () => {
  console.log(`PinBoard home: http://127.0.0.1:${teacherPort}`);
});

participantApp.listen(participantPort, "127.0.0.1", () => {
  console.log(`PinBoard participant listener: ${participantOrigin}`);
});

for (const signal of ["SIGINT", "SIGTERM"] as const) {
  process.once(signal, async () => {
    await relay.stop();
    process.exit(0);
  });
}
