import { DurableObject } from "cloudflare:workers";
import { maxWordLength, responseIdPattern, validWord } from "./words.mjs";
import { handleLive } from "./live.mjs";
export { ClassroomBridge } from "./live.mjs";

const joinPath = "/sharedboard";
const submitPath = joinPath + "/word";
const teacherPath = joinPath + "/teacher-test";
const objectName = "wechat-mobile-words-v1";
const retentionMs = 60 * 60 * 1000;
const maxPending = 500;

export class MobileWordTest extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    this.sql = ctx.storage.sql;
    this.sql.exec(`CREATE TABLE IF NOT EXISTS words (
      id TEXT PRIMARY KEY, word TEXT NOT NULL, received_at INTEGER NOT NULL
    )`);
  }

  async submit(id, word) {
    const now = Date.now();
    this.removeExpired(now);
    await this.scheduleCleanup(now);
    const duplicate = this.sql.exec("SELECT 1 FROM words WHERE id = ?", id).toArray().length > 0;
    if (!duplicate && this.sql.exec("SELECT count(*) AS total FROM words").one().total >= maxPending) return false;
    this.sql.exec("INSERT OR IGNORE INTO words VALUES (?, ?, ?)", id, word, now);
    return true;
  }

  read() {
    return this.sql.exec(
      "SELECT id, word, received_at AS receivedAt FROM words WHERE received_at > ? ORDER BY received_at, id",
      Date.now() - retentionMs,
    ).toArray();
  }

  async alarm() {
    const now = Date.now();
    this.removeExpired(now);
    if (this.sql.exec("SELECT 1 FROM words LIMIT 1").toArray().length) await this.scheduleCleanup(now);
  }

  removeExpired(now) {
    this.sql.exec("DELETE FROM words WHERE received_at <= ?", now - retentionMs);
  }

  async scheduleCleanup(now) {
    const first = this.sql.exec("SELECT MIN(received_at) AS first FROM words").one().first;
    await this.ctx.storage.setAlarm((first ?? now) + retentionMs);
  }
}

function page(title, content) {
  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <meta name="robots" content="noindex, nofollow">
  <title>SharedBoard · Mobile data test</title>
  <style>
    :root { color-scheme: light; font: 16px/1.55 system-ui, sans-serif; color: #20221f; background: #f4efe4; }
    body { margin: 0; }
    main { box-sizing: border-box; max-width: 31rem; margin: 0 auto; padding: clamp(2rem, 13vh, 7rem) 1.25rem 3rem; }
    header { margin-bottom: 2rem; font-weight: 750; letter-spacing: -.03em; }
    section { padding: clamp(1.25rem, 5vw, 2rem); background: #fffcf5; border: 1px solid #d7cebd; border-radius: 1rem; }
    h1 { margin: 0 0 .75rem; font: 500 clamp(2rem, 8vw, 3rem)/1.05 Georgia, serif; letter-spacing: -.04em; }
    p { margin: 0; max-width: 35ch; }
    form { margin: 1.5rem 0 0; }
    label { display: block; margin-bottom: .4rem; font-weight: 650; }
    input { box-sizing: border-box; width: 100%; min-height: 3rem; margin-bottom: .8rem; padding: .65rem .75rem; border: 1px solid #736d62; border-radius: .5rem; font: inherit; }
    button { width: 100%; min-height: 3rem; border: 0; border-radius: .5rem; padding: .75rem 1rem; background: #25483e; color: #fff; font: inherit; font-weight: 650; cursor: pointer; }
    a { display: inline-block; margin-top: 1rem; color: #25483e; }
    :is(button, input):focus-visible { outline: 3px solid #25483e; outline-offset: 4px; }
  </style>
</head>
<body>
  <main>
    <header>SharedBoard</header>
    <section>
      <h1>${title}</h1>
      ${content}
    </section>
  </main>
</body>
</html>`;
}

const pageHeaders = {
  "Content-Type": "text/html; charset=utf-8",
  "Cache-Control": "no-store",
  "Content-Security-Policy": "default-src 'none'; style-src 'unsafe-inline'; form-action 'self'; base-uri 'none'; frame-ancestors 'none'",
  "Referrer-Policy": "same-origin",
  "X-Content-Type-Options": "nosniff",
  "X-Robots-Tag": "noindex, nofollow",
};

const joinForm = `<p>Join this demo anonymously. No account or name is needed.</p>
  <form method="post" action="${joinPath}"><button type="submit">Join demo</button></form>`;
const wordForm = (id = crypto.randomUUID()) => `<p>Send a short word or phrase to the teacher board. Please leave out names and personal details.</p>
  <form method="post" action="${submitPath}">
    <input type="hidden" name="id" value="${id}">
    <label for="word">Word or phrase</label>
    <input id="word" name="word" maxlength="${maxWordLength}" autocomplete="off" required>
    <button type="submit">Send word</button>
  </form>`;

function html(title, content, status = 200) {
  return new Response(page(title, content), { status, headers: pageHeaders });
}

async function readForm(request) {
  if (!request.headers.get("Content-Type")?.startsWith("application/x-www-form-urlencoded") || !request.body) return null;
  const reader = request.body.getReader();
  const decoder = new TextDecoder();
  let body = "";
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > 1024) {
      await reader.cancel();
      return null;
    }
    body += decoder.decode(value, { stream: true });
  }
  body += decoder.decode();
  return new URLSearchParams(body);
}

function teacherAuthorized(request, key) {
  if (!key?.match(/^[0-9a-f]{64}$/)) return false;
  const provided = request.headers.get("Authorization")?.match(/^Bearer ([0-9a-f]{64})$/)?.[1];
  if (!provided) return false;
  const bytes = new TextEncoder();
  return crypto.subtle.timingSafeEqual(bytes.encode(provided), bytes.encode(key));
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const live = await handleLive(request, url, env);
    if (live) return live;
    const isJoin = url.pathname === joinPath || url.pathname === joinPath + "/";
    if (!isJoin && url.pathname !== submitPath && url.pathname !== teacherPath) {
      return fetch(request);
    }

    if (url.pathname === teacherPath) {
      if (!teacherAuthorized(request, env.BOARD_KEY)) return new Response(null, { status: 404 });
      if (request.method !== "GET") return new Response(null, { status: 405, headers: { Allow: "GET" } });
      const words = await env.TEST_WORD.getByName(objectName).read();
      return Response.json({ words }, { headers: { "Cache-Control": "no-store" } });
    }

    if (isJoin && request.method === "GET") return html("Mobile data test", joinForm);
    if (isJoin && request.method === "HEAD") return new Response(null, { headers: pageHeaders });
    if (request.method !== "POST") {
      return new Response(null, { status: 405, headers: { Allow: isJoin ? "GET, HEAD, POST" : "POST" } });
    }
    const origin = request.headers.get("Origin");
    if (origin && origin !== url.origin) return new Response(null, { status: 403 });
    if (isJoin) return html("Joined successfully", wordForm());

    if (!env.BOARD_KEY) return html("Test unavailable", "<p>The teacher hasn't started this test yet.</p>", 503);
    const form = await readForm(request);
    const id = form?.get("id");
    const word = validWord(form?.get("word"));
    if (!word || !responseIdPattern.test(id ?? "")) {
      return html("Enter a short word or phrase", wordForm(), 400);
    }
    if (!await env.TEST_WORD.getByName(objectName).submit(id, word)) {
      return html("Test is full", "<p>Please try again later.</p>", 429);
    }
    return html("Word sent", `<p>Your word is ready for the teacher board.</p><a href="${joinPath}">Send another word</a>`);
  },
};
