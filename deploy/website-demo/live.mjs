import { DurableObject } from "cloudflare:workers";

const maxBody = 16_384;
const maxPending = 80;
const prefix = "/sharedboard/live/";
const livePattern = /^\/sharedboard\/live\/([A-Za-z0-9_-]{24})(\/.*)$/;
const connectPattern = /^\/sharedboard\/connect\/([A-Za-z0-9_-]{24})$/;
const routes = [
  ["GET", /^\/join\/[A-Za-z0-9_-]{32}$/],
  ["GET", /^\/assets\/[\w-]+\.(?:css|js)$/],
  ["GET", /^\/api\/sessions\/[A-Za-z0-9_-]{32}(?:\/me)?$/],
  ["POST", /^\/api\/sessions\/[A-Za-z0-9_-]{32}\/(?:join|brainstorm)$/],
  ["PUT", /^\/api\/sessions\/[A-Za-z0-9_-]{32}\/mcq$/],
];

function error(status, code) {
  return Response.json({ error: code }, { status, headers: { "Cache-Control": "no-store" } });
}

export function keyMatches(provided, key) {
  if (!key?.match(/^[0-9a-f]{64}$/) || !provided?.match(/^[0-9a-f]{64}$/)) return false;
  const bytes = new TextEncoder();
  return crypto.subtle.timingSafeEqual(bytes.encode(provided), bytes.encode(key));
}

export class ClassroomBridge extends DurableObject {
  pending = new Map();
  awaitingPull = null;
  availableUntil = 0;

  ready() {
    this.availableUntil = Date.now() + 35000;
  }

  async request(details) {
    if (Date.now() >= this.availableUntil || this.pending.size >= maxPending) return null;
    return new Promise((resolve) => {
      const id = crypto.randomUUID();
      const timer = setTimeout(() => {
        this.pending.delete(id);
        resolve(null);
      }, 8000);
      this.pending.set(id, { details, dispatched: false, resolve, timer });
      this.awaitingPull?.();
    });
  }

  drain() {
    const batch = [];
    for (const [id, item] of this.pending) {
      if (!item.dispatched) {
        item.dispatched = true;
        batch.push({ id, ...item.details });
        if (batch.length === 16) break;
      }
    }
    return batch;
  }

  async pull() {
    this.ready();
    const queued = this.drain();
    if (queued.length) return queued;
    if (this.awaitingPull) return [];
    return new Promise((resolve) => {
      const ready = () => {
        clearTimeout(timer);
        this.awaitingPull = null;
        resolve(this.drain());
      };
      const timer = setTimeout(ready, 15000);
      this.awaitingPull = ready;
    });
  }

  complete(id, result) {
    const pending = this.pending.get(id);
    if (!pending) return;
    clearTimeout(pending.timer);
    this.pending.delete(id);
    pending.resolve(result);
  }

  stop() {
    this.availableUntil = 0;
    for (const id of this.pending.keys()) this.complete(id, null);
    this.awaitingPull?.();
  }
}

async function readLimited(request, limit) {
  if (!request.body) return "";
  const reader = request.body.getReader();
  const decoder = new TextDecoder();
  let text = "";
  let size = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) return text + decoder.decode();
    size += value.byteLength;
    if (size > limit) {
      await reader.cancel();
      return null;
    }
    text += decoder.decode(value, { stream: true });
  }
}

export async function handleLive(request, url, env) {
  const connection = url.pathname.match(connectPattern);
  if (connection) {
    const key = request.headers.get("Authorization")?.slice(7);
    if (!request.headers.get("Authorization")?.startsWith("Bearer ") || !keyMatches(key, env.LIVE_KEY)) return error(404, "not_found");
    const object = env.CLASSROOM.getByName(connection[1]);
    if (request.method === "HEAD") {
      await object.ready();
      return new Response(null, { status: 204, headers: { "Cache-Control": "no-store" } });
    }
    if (request.method === "GET") return Response.json(await object.pull(), { headers: { "Cache-Control": "no-store" } });
    if (request.method === "DELETE") {
      await object.stop();
      return new Response(null, { status: 204 });
    }
    if (request.method === "POST") {
      const text = await readLimited(request, 900_000);
      if (!text) return error(400, "invalid_result");
      let reply;
      try { reply = JSON.parse(text); } catch { return error(400, "invalid_result"); }
      if (typeof reply?.id !== "string") return error(400, "invalid_result");
      await object.complete(reply.id, reply);
      return new Response(null, { status: 204 });
    }
    return error(405, "method_not_allowed");
  }

  const match = url.pathname.match(livePattern);
  if (!match) return null;
  const [, route, path] = match;
  if (!routes.some(([method, pattern]) => method === request.method && pattern.test(path))) return error(404, "not_found");
  const origin = request.headers.get("Origin");
  if (origin && origin !== url.origin) return error(403, "origin_not_allowed");
  const body = await readLimited(request, maxBody);
  if (body === null) return error(413, "payload_too_large");
  const result = await env.CLASSROOM.getByName(route).request({
    path, method: request.method, body,
    authorization: request.headers.get("Authorization"),
    contentType: request.headers.get("Content-Type"),
    client: request.headers.get("CF-Connecting-IP"),
  });
  if (!result) {
    if (path.startsWith("/join/")) {
      return new Response("SharedBoard is offline. Ask your teacher to start the live session and scan the current QR again.", { status: 503, headers: { "Cache-Control": "no-store" } });
    }
    return error(503, "classroom_offline");
  }
  const headers = {
    "Cache-Control": "no-store",
    "Content-Type": result.contentType || "application/octet-stream",
    "Referrer-Policy": "no-referrer",
    "X-Content-Type-Options": "nosniff",
    "X-Robots-Tag": "noindex, nofollow",
    "Content-Security-Policy": "default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; connect-src 'self'; base-uri 'none'; frame-ancestors 'none'",
  };
  if (result.status === 204) return new Response(null, { status: 204, headers });
  if (path.startsWith("/join/") && result.status === 200) {
    const html = result.body.replaceAll('"/assets/', '"' + prefix + route + "/assets/");
    return new Response(html, { status: result.status, headers });
  }
  return new Response(result.body, { status: result.status, headers });
}
