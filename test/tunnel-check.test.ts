import { EventEmitter } from "node:events";
import { get } from "node:https";
import { Readable } from "node:stream";
import { afterEach, expect, test, vi } from "vitest";
import { createTunnelProbe } from "../server/tunnel-check.js";

vi.mock("node:https", () => ({ get: vi.fn() }));
const hostname = "class-check.trycloudflare.com";
const origin = "https://" + hostname;
const marker = "a".repeat(22);
const edge = "104.16.12.34";
const failure = (code: string) => new TypeError("fetch failed", { cause: { code } });
const answer = (data = edge, name = hostname, type = 1) => ({ name, type, data });
const dns = (...answers: ReturnType<typeof answer>[]) => Response.json({ Status: 0, Answer: answers });

afterEach(() => {
  vi.unstubAllGlobals();
  vi.resetAllMocks();
  vi.useRealTimers();
});

function serveMarker(value = marker, statusCode = 200, contentType = "application/json") {
  vi.mocked(get).mockImplementationOnce((_url, _options, callback) => {
    const message = Object.assign(Readable.from([Buffer.from(JSON.stringify({ marker: value }))]), {
      statusCode, headers: { "content-type": contentType },
    });
    queueMicrotask(() => callback!(message as never));
    return new EventEmitter() as never;
  });
}

test("a healthy connection checks the public marker without querying another resolver", async () => {
  const request = vi.fn().mockResolvedValue(Response.json({ marker }));
  vi.stubGlobal("fetch", request);
  expect(await createTunnelProbe(origin, marker)()).toBe(true);
  expect(request).toHaveBeenCalledTimes(1);
  expect(request).toHaveBeenCalledWith(origin + "/api/ready", expect.objectContaining({ redirect: "error" }));
  expect(get).not.toHaveBeenCalled();
});

test.each(["ECONNRESET", "ENOTFOUND", "EAI_AGAIN", "ETIMEDOUT"])("recovers from %s with a scoped lookup and the original TLS hostname", async code => {
  const request = vi.fn().mockRejectedValueOnce(failure(code)).mockResolvedValueOnce(dns(answer()));
  vi.stubGlobal("fetch", request);
  serveMarker();
  expect(await createTunnelProbe(origin, marker)()).toBe(true);
  const [resolver, options] = request.mock.calls[1];
  expect(String(resolver)).toBe("https://cloudflare-dns.com/dns-query?name=" + hostname + "&type=A");
  expect(options.redirect).toBe("error");
  expect(get).toHaveBeenCalledTimes(1);
  const [url, tls] = vi.mocked(get).mock.calls[0] as any[];
  expect(String(url)).toBe(origin + "/api/ready");
  expect(tls).toMatchObject({ agent: false, family: 4, rejectUnauthorized: true, servername: hostname });
  const resolved = vi.fn();
  tls.lookup(hostname, {}, resolved);
  expect(resolved).toHaveBeenCalledWith(null, edge, 4);
});

test("only the generated tunnel host can trigger recovery", () => {
  for (const invalid of ["http://localhost:4311", "https://api.trycloudflare.com", origin + ".example.org",
    origin + "/join/private", origin + "?token=x", "https://another.example"]) {
    expect(() => createTunnelProbe(invalid, marker)).toThrow();
  }
});

test("does not retry certificate failures, redirects, HTTP errors or wrong markers through another resolver", async () => {
  const request = vi.fn().mockRejectedValueOnce(failure("ERR_TLS_CERT_ALTNAME_INVALID"))
    .mockRejectedValueOnce(new TypeError("redirect"))
    .mockResolvedValueOnce(new Response(null, { status: 503 }))
    .mockResolvedValueOnce(Response.json({ marker: "b".repeat(22) }));
  vi.stubGlobal("fetch", request);
  const probe = createTunnelProbe(origin, marker);
  for (let i = 0; i < 4; i++) expect(await probe()).toBe(false);
  expect(request).toHaveBeenCalledTimes(4);
  expect(get).not.toHaveBeenCalled();
});

test("ignores private, synthetic, unrelated and malformed DNS answers", async () => {
  const request = vi.fn().mockRejectedValueOnce(failure("ECONNRESET")).mockResolvedValueOnce(dns(
    ...["127.0.0.1", "10.0.1.2", "192.168.0.2", "169.254.169.254", "198.18.0.1", "0.0.0.0", "bad"].map(ip => answer(ip)),
    answer(edge, "unrelated.example"), answer(edge, hostname, 28)));
  vi.stubGlobal("fetch", request);
  expect(await createTunnelProbe(origin, marker)()).toBe(false);
  expect(get).not.toHaveBeenCalled();
});

test("the alternate route still requires a matching marker, JSON and a successful response", async () => {
  const request = vi.fn().mockRejectedValueOnce(failure("ENOTFOUND")).mockResolvedValueOnce(dns(answer()));
  vi.stubGlobal("fetch", request);
  serveMarker("b".repeat(22));
  serveMarker(marker, 302);
  serveMarker(marker, 200, "text/html");
  serveMarker();
  const probe = createTunnelProbe(origin, marker);
  for (let i = 0; i < 3; i++) expect(await probe()).toBe(false);
  expect(await probe()).toBe(true);
  expect(request).toHaveBeenCalledTimes(2);
});

test("a late DNS record can recover after the old 25 second cutoff without polling the resolver every second", async () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  let published = false;
  const request = vi.fn(async (url: string | URL) => {
    if (String(url).startsWith(origin)) throw failure("ENOTFOUND");
    return published ? dns(answer()) : Response.json({ Status: 3 });
  });
  vi.stubGlobal("fetch", request);
  const probe = createTunnelProbe(origin, marker);
  for (let i = 0; i < 28; i++) {
    expect(await probe()).toBe(false);
    vi.advanceTimersByTime(1000);
  }
  expect(request.mock.calls.filter(([url]) => String(url).includes("dns-query"))).toHaveLength(7);
  expect(get).not.toHaveBeenCalled();
  published = true;
  serveMarker();
  expect(await probe()).toBe(true);
});

test("resolver failures leave system DNS available for the next attempt", async () => {
  const request = vi.fn().mockRejectedValueOnce(failure("ENOTFOUND")).mockRejectedValueOnce(failure("EAI_AGAIN"))
    .mockResolvedValueOnce(Response.json({ marker }));
  vi.stubGlobal("fetch", request);
  const probe = createTunnelProbe(origin, marker);
  expect(await probe()).toBe(false);
  expect(await probe()).toBe(true);
  expect(get).not.toHaveBeenCalled();
});
