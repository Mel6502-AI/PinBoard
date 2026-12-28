import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { startClassroom } from "./classroom.js";
import { SiteRelay } from "./site-relay.js";

const moduleDir = dirname(fileURLToPath(import.meta.url));
const projectDir = join(moduleDir, import.meta.url.endsWith(".ts") ? ".." : "../..");
const practice = process.argv.includes("--practice");
const liveKey = process.env.SHAREDBOARD_LIVE_KEY;
const classroom = await startClassroom({
  practice,
  databasePath: practice
    ? join(projectDir, "data/practice.sqlite")
    : process.env.SHAREDBOARD_DATABASE ?? join(projectDir, "data/sharedboard.sqlite"),
  clientDir: join(projectDir, "dist/client"),
  teacherPort: Number(process.env.SHAREDBOARD_TEACHER_PORT ?? 4310),
  participantPort: Number(process.env.SHAREDBOARD_PARTICIPANT_PORT ?? 4311),
  makeRelay: liveKey ? origin => new SiteRelay(liveKey, process.env.SHAREDBOARD_LIVE_ORIGIN, origin) : undefined,
});

if (practice) console.log("Practice mode. Student links only open on this computer.");
console.log("PinBoard home: " + classroom.teacherOrigin);
console.log("PinBoard participant listener: " + classroom.participantOrigin);

for (const signal of ["SIGINT", "SIGTERM"] as const) {
  process.once(signal, async () => {
    await classroom.stop();
    process.exit(0);
  });
}
