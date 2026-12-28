/** A QR code is untrusted. Accept only the join paths issued by PinBoard. */
export function studentLink(input: string, allowPractice = false): string | null {
  let url: URL;
  try { url = new URL(input.trim()); } catch { return null; }
  if (url.password || url.username || url.hash || url.search) return null;
  const hosted = url.origin === "https://melvynkui.com" &&
    /^\/sharedboard\/live\/[\w-]{24}\/join\/[\w-]{32}$/.test(url.pathname);
  const tunnel = /^https:\/\/[a-z0-9-]+\.trycloudflare\.com$/.test(url.origin);
  const wifi = url.protocol === "http:" && Number(url.port) >= 1024 &&
    /^(?:10\.\d+|192\.168|172\.(?:1[6-9]|2\d|3[01]))\.\d+\.\d+$/.test(url.hostname);
  const local = allowPractice && url.protocol === "http:" && ["127.0.0.1", "localhost"].includes(url.hostname);
  return hosted || ((tunnel || local || wifi) && /^\/join\/[\w-]{32}$/.test(url.pathname)) ? url.origin + url.pathname : null;
}
