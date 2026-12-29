import { once } from "node:events";
import { mkdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { createServer, type Server } from "node:http";
import express from "express";
import { createParticipantApp } from "./participant-app.js";
import { createTeacherApp } from "./teacher-app.js";
import { DesktopRelay } from "./desktop-relay.js";
import { CloudflareQuickTunnel, type Relay } from "./relay.js";
import { createSecret } from "./security.js";
import { Lesson } from "./lesson.js";

interface Options {
  databasePath: string;
  clientDir: string;
  practice: boolean;
  participantPort?: number;
  teacherPort?: number;
  desktopSecret?: string;
  makeRelay?: (participantOrigin: string) => Relay;
}

function serveClient(app: express.Express, clientDir: string) {
  app.use(express.static(clientDir, { index: false, maxAge: "1h" }));
  app.all("/api/{*path}", (_request, response) => response.status(404).json({ error: "not_found" }));
  app.get("/{*path}", (_request, response) => response.sendFile(join(clientDir, "index.html")));
}

// Reserve the listeners directly. Port 0 lets the OS assign unused ports, even
// with a command-line Studio or another practice library already running.
export async function startClassroom(options: Options) {
  const { databasePath, practice, clientDir, desktopSecret } = options;
  const servers: Server[] = [];
  const lesson = new Lesson();
  let relay: Relay | undefined;
  async function listen(app: express.Express, port = 0) {
    const server = createServer(app);
    servers.push(server);
    server.listen(port, "127.0.0.1");
    await once(server, "listening");
    const address = server.address();
    if (!address || typeof address === "string") throw new Error("No local listener");
    return "http://127.0.0.1:" + address.port;
  }
  async function stop() {
    lesson.end();
    await Promise.all(servers.splice(0).map(server => new Promise<void>(resolve => {
      server.close(() => resolve());
      server.closeAllConnections();
    })));
    await relay?.stop();
  }
  mkdirSync(dirname(databasePath), { recursive: true });
  try {
    const student = createParticipantApp({ databasePath, lesson });
    const marker = createSecret(16);
    student.get("/api/ready", (_request, response) => response.json({ marker }));
    student.get("/", (_request, response) => response.redirect("/students"));
    serveClient(student, clientDir);
    const participantOrigin = await listen(student, options.participantPort);
    relay = practice
      ? { start: async () => participantOrigin, stop: async () => {} }
      : options.makeRelay?.(participantOrigin) ?? new CloudflareQuickTunnel();
    if (desktopSecret && !practice) relay = new DesktopRelay(student, relay);

    const teacher = express();
    teacher.disable("x-powered-by");
    teacher.use((request, response, next) => {
      const host = request.get("host");
      const port = request.socket.localPort;
      if ((host !== "127.0.0.1:" + port && host !== "localhost:" + port) ||
          (desktopSecret && request.get("X-PinBoard-Desktop") !== desktopSecret)) {
        response.sendStatus(403);
        return;
      }
      response.set({
        "Content-Security-Policy": "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; font-src 'self' data:; frame-ancestors 'none'; object-src 'none'; base-uri 'none'",
        "Referrer-Policy": "no-referrer",
      });
      next();
    });
    teacher.use(createTeacherApp({ databasePath, participantOrigin, relay, practice, desktop: Boolean(desktopSecret), lesson }));
    serveClient(teacher, clientDir);
    const teacherOrigin = await listen(teacher, options.teacherPort);
    return { teacherOrigin, participantOrigin, stop };
  } catch (error) {
    await stop();
    throw error;
  }
}
