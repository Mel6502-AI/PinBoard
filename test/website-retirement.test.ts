import { expect, test, vi } from "vitest";
import worker from "../deploy/website-demo/worker.mjs";

vi.mock("cloudflare:workers", () => ({ DurableObject: class {} }));

const root = "https://melvynkui.com/sharedboard";
const room = "a".repeat(24);
const token = "b".repeat(32);
const invitation = "/live/" + room + "/join/" + token;
const session = "/live/" + room + "/api/sessions/" + token;

test("only visits to the old test page redirect to the showcase, without query parameters", () => {
  for (const method of ["GET", "HEAD"]) {
    for (const suffix of ["", "/", "?old=1"]) {
      const response = worker.fetch(new Request(root + suffix, { method }));
      expect(response.status).toBe(302);
      expect(response.headers.get("Location")).toBe("https://melvynkui.com/pinboard");
      expect(response.headers.get("Referrer-Policy")).toBe("no-referrer");
    }
  }
});

test("expired classroom links and submissions never forward a student or their answer", async () => {
  const retired = ["", "/word", "/teacher-test", "/connect/" + room, invitation, session,
    session + "/join", session + "/brainstorm", session + "/mcq"];
  for (const suffix of retired) {
    for (const method of ["GET", "HEAD", "POST", "PUT", "OPTIONS"]) {
      if (!suffix && (method === "GET" || method === "HEAD")) continue;
      const body = method === "POST" || method === "PUT" ? "answer" : undefined;
      const request = new Request(root + suffix, { method, body });
      const response = worker.fetch(request);
      expect(response.status).toBe(410);
      expect(response.headers.has("Location")).toBe(false);
      expect(response.headers.get("Cache-Control")).toBe("no-store");
      expect(request.bodyUsed).toBe(false);
      if (method === "GET" && suffix === invitation) expect(await response.text()).toContain("new QR code");
    }
  }
});
