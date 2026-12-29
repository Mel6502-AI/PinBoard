import { spawn } from "node:child_process";
import { EventEmitter } from "node:events";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { expect, test, vi } from "vitest";
import { startClassroom } from "../server/classroom.js";

vi.mock("node:child_process", () => ({ spawn: vi.fn() }));

test("only a provisioning 429 pauses new Internet requests, without disclosing the helper output", async () => {
  const dir = await mkdtemp(join(tmpdir(), "pinboard-limit-"));
  const room = await startClassroom({ databasePath: join(dir, "test.sqlite"), clientDir: resolve("dist/client"),
    practice: false, desktopSecret: "test-studio" });
  const start = () => fetch(room.teacherOrigin + "/api/relay/start", {
    method: "POST", headers: { "X-PinBoard-Desktop": "test-studio" },
  });
  let diagnostic = "connection failed at 11:29:01.429";
  vi.mocked(spawn).mockImplementation(() => {
    const child = Object.assign(new EventEmitter(), { stdout: new EventEmitter(), stderr: new EventEmitter() });
    queueMicrotask(() => {
      child.stderr.emit("data", Buffer.from(diagnostic.slice(0, 17)));
      child.emit("exit", 1);
      child.stderr.emit("data", Buffer.from(diagnostic.slice(17)));
      child.emit("close", 1);
    });
    return child as ReturnType<typeof spawn>;
  });
  const now = Date.now();
  const time = vi.spyOn(Date, "now").mockReturnValue(now);
  try {
    expect((await start()).status).toBe(503);
    diagnostic = "quick tunnel provisioning failed with status 429: [10000] internal message";
    const blocked = await start();
    expect(blocked.status).toBe(429);
    expect(await blocked.json()).toEqual({ error: "relay_rate_limited" });
    expect(blocked.headers.get("retry-after")).toBe("60");
    time.mockReturnValue(now + 15_000);
    const retry = await start();
    expect(retry.status).toBe(429);
    expect(retry.headers.get("retry-after")).toBe("45");
    expect(spawn).toHaveBeenCalledTimes(2);
    time.mockReturnValue(now + 60_000);
    diagnostic = "quick tunnel provisioning failed with status 503";
    expect((await start()).status).toBe(503);
    expect(spawn).toHaveBeenCalledTimes(3);
  } finally {
    time.mockRestore();
    vi.resetAllMocks();
    await room.stop();
    await rm(dir, { recursive: true, force: true });
  }
});
