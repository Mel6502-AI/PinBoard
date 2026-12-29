import { afterEach, expect, test, vi } from "vitest";
import { once } from "node:events";
import express from "express";
import { DesktopRelay } from "../server/desktop-relay.js";
import { readinessMarker } from "../server/tunnel-check.js";
import { studentLink } from "../src/student-link.js";

afterEach(() => vi.restoreAllMocks());
test("local mode only serves the student app on the chosen adapter and closes the listener", async () => {
  const student = express();
  student.get("/api/ready", (_req, res) => res.json({ marker: "a".repeat(22) }));
  const tunnel = { start: vi.fn(async () => "https://example.trycloudflare.com"), stop: vi.fn(async () => {}) };
  const relay = new DesktopRelay(student, tunnel, () => ["127.0.0.1"]);
  const local = "http://127.0.0.1:4311";
  try {
    await expect(relay.start(local, "0.0.0.0")).rejects.toThrow("network_unavailable");
    const base = await relay.start(local, "127.0.0.1");
    expect(await readinessMarker(base)).toBe("a".repeat(22));
    expect((await fetch(base + "/api/library")).status).toBe(404);
    expect(relay.bindSession("https://example.invalid", "join")).toBe(false);
    expect(relay.bindSession(base, "join")).toBe(true);
    expect(tunnel.start).not.toHaveBeenCalled();
    await relay.stop();
    await expect(fetch(base + "/api/ready")).rejects.toThrow();
    expect(await relay.start(local)).toBe("https://example.trycloudflare.com");
    expect(tunnel.start).toHaveBeenCalledWith(local);
  } finally { await relay.stop(); }
});

test("the readiness check rejects unexpected pages, missing markers and redirects", async () => {
  const app = express();
  app.get("/api/ready", (_req, res) => res.status(405).send("Unavailable"));
  app.get("/redirect/api/ready", (_req, res) => res.redirect("/ok/api/ready"));
  app.get("/ok/api/ready", (_req, res) => res.json({ marker: "z".repeat(22) }));
  app.get("/wrong/api/ready", (_req, res) => res.json({ marker: "bad" }));
  const server = app.listen(0, "127.0.0.1");
  await once(server, "listening");
  try {
    const address = server.address();
    if (!address || typeof address === "string") throw new Error("No listener");
    const base = "http://127.0.0.1:" + address.port;
    expect(await readinessMarker(base)).toBeNull();
    expect(await readinessMarker(base + "/wrong")).toBeNull();
    await expect(readinessMarker(base + "/redirect")).rejects.toThrow();
    expect(await readinessMarker(base + "/ok")).toBe("z".repeat(22));
  } finally { server.closeAllConnections(); server.close(); }
});

test("phone links accept PinBoard invites only, keeping practice on the teacher device", () => {
  const join = "/join/" + "B".repeat(32);
  const hosted = "https://melvynkui.com/sharedboard/live/" + "a".repeat(24) + join;
  expect(studentLink(hosted)).toBeNull();
  for (const origin of ["http://192.168.1.10:57292", "http://10.1.2.4:14002", "http://172.27.0.9:14253", "https://example.trycloudflare.com"]) {
    expect(studentLink(origin + join)).toBe(origin + join);
  }
  for (const origin of ["https://example.trycloudflare.com.evil.test","https://wrong.example","http://192.168.1.10:80",
    "http://127.0.0.1:4311", "http://172.32.4.2:5678", "https://user@example.trycloudflare.com", "javascript:alert(1)"]) {
    expect(studentLink(origin + join)).toBeNull();
  }
  expect(studentLink(hosted + "?external=1")).toBeNull();
  expect(studentLink("http://127.0.0.1:4311" + join, true)).toBeTruthy();
});
