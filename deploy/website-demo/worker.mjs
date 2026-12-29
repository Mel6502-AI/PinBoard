import { DurableObject } from "cloudflare:workers";

// Preserve the old migration history without binding either namespace to
// requests. The last scheduled test cleanup still respects its one-hour limit.
export class ClassroomBridge extends DurableObject {}
export class MobileWordTest extends DurableObject {
  async alarm() {
    const sql = this.ctx.storage.sql;
    if (!sql.exec("SELECT 1 FROM sqlite_master WHERE type='table' AND name='words'").toArray().length) return;
    sql.exec("DELETE FROM words WHERE received_at <= ?", Date.now() - 3_600_000);
    const first = sql.exec("SELECT MIN(received_at) AS first FROM words").one().first;
    if (first != null) await this.ctx.storage.setAlarm(first + 3_600_000);
  }
}

const headers = {
  "Cache-Control": "no-store",
  "Content-Security-Policy": "default-src 'none'; frame-ancestors 'none'",
  "Content-Type": "text/plain; charset=utf-8",
  "Referrer-Policy": "no-referrer",
  "X-Content-Type-Options": "nosniff",
  "X-Robots-Tag": "noindex, nofollow",
};

export default {
  fetch(request) {
    const path = new URL(request.url).pathname;
    const read = request.method === "GET" || request.method === "HEAD";
    if (read && (path === "/sharedboard" || path === "/sharedboard/")) {
      // Never forward query strings, old invitations or form submissions.
      return new Response(null, { status: 302, headers: { ...headers, Location: "https://melvynkui.com/pinboard" } });
    }
    const notice = request.method === "GET" && path.startsWith("/sharedboard/live/")
      ? "This class link has expired. Ask your teacher for a new QR code from the PinBoard desktop app."
      : null;
    return new Response(notice, { status: 410, headers });
  },
};
