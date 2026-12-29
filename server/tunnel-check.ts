import { get } from "node:https";
import { BlockList, isIPv4 } from "node:net";

export async function readinessMarker(origin: string) {
  const response = await fetch(origin + "/api/ready", {
    redirect: "error", signal: AbortSignal.timeout(3500), cache: "no-store",
  });
  if (!response.ok || !response.headers.get("content-type")?.includes("application/json")) return null;
  const { marker } = await response.json() as { marker?: unknown };
  return typeof marker === "string" && marker.length === 22 ? marker : null;
}

// Some DNS proxies return a synthetic address for newly issued tunnel names.
// Only a connection failure warrants a second lookup. An HTTP response, a
// redirect or a certificate error must never be treated as a DNS failure.
const connectionFailures = new Set([
  "ENOTFOUND", "EAI_AGAIN", "ECONNRESET", "ECONNREFUSED", "ETIMEDOUT",
  "ENETUNREACH", "EHOSTUNREACH", "UND_ERR_CONNECT_TIMEOUT",
]);

const reserved = new BlockList();
for (const [address, prefix] of [
  ["0.0.0.0", 8], ["10.0.0.0", 8], ["100.64.0.0", 10], ["127.0.0.0", 8],
  ["169.254.0.0", 16], ["172.16.0.0", 12], ["192.0.0.0", 24], ["192.0.2.0", 24],
  ["192.88.99.0", 24], ["192.168.0.0", 16], ["198.18.0.0", 15], ["198.51.100.0", 24],
  ["203.0.113.0", 24], ["224.0.0.0", 3],
] as const) reserved.addSubnet(address, prefix);

async function tunnelAddresses(hostname: string) {
  const resolver = new URL("https://cloudflare-dns.com/dns-query");
  resolver.searchParams.set("name", hostname);
  resolver.searchParams.set("type", "A");
  const response = await fetch(resolver, {
    headers: { accept: "application/dns-json" }, redirect: "error",
    cache: "no-store", signal: AbortSignal.timeout(3000),
  });
  if (!response.ok) return [];
  const dns = await response.json() as { Status: number; Answer?: { name: string; type: number; data: string }[] };
  if (dns.Status !== 0 || !Array.isArray(dns.Answer)) return [];
  return dns.Answer.filter(record => record?.type === 1 &&
    (record.name === hostname || record.name === hostname + ".") &&
    isIPv4(record.data) && !reserved.check(record.data)).map(record => record.data);
}

// Override resolution for this one GET only. Keep the tunnel hostname for
// Host, SNI and TLS verification. Never forward an invitation or class data.
function verifyAddress(hostname: string, address: string, expected: string) {
  return new Promise<boolean>(resolve => {
    const request = get("https://" + hostname + "/api/ready", {
      agent: false, family: 4, servername: hostname, rejectUnauthorized: true,
      lookup: (_name, _options, done) => done(null, address, 4),
      signal: AbortSignal.timeout(3500), headers: { "cache-control": "no-store" },
    }, response => {
      response.on("error", () => resolve(false));
      if (response.statusCode !== 200 || !response.headers["content-type"]?.includes("application/json")) {
        response.destroy();
        return resolve(false);
      }
      let body = "";
      response.on("data", chunk => {
        body += chunk;
        if (body.length > 1024) {
          response.destroy();
          resolve(false);
        }
      });
      response.on("end", () => {
        try { resolve(JSON.parse(body)?.marker === expected); }
        catch { resolve(false); }
      });
    });
    request.on("error", () => resolve(false));
  });
}

export function createTunnelProbe(origin: string, expected: string) {
  if (!/^https:\/\/(?!api\.)[a-z0-9-]+\.trycloudflare\.com$/i.test(origin)) throw new Error("invalid_tunnel");
  const hostname = new URL(origin).hostname;
  // Reuse answers only for this tunnel's short startup window.
  let addresses: string[] = [];
  let refreshAt = 0;
  let attempt = 0;
  return async () => {
    if (Date.now() >= refreshAt) addresses = [];
    if (!addresses.length) {
      try { return await readinessMarker(origin) === expected; }
      catch (error) {
        if (!(error instanceof Error)) return false;
        const code = (error.cause as NodeJS.ErrnoException | undefined)?.code;
        if (error.name !== "TimeoutError" && !connectionFailures.has(code ?? "")) return false;
      }
      if (Date.now() < refreshAt) return false;
      addresses = await tunnelAddresses(hostname).catch(() => []);
      // A newly allocated hostname can take time to propagate. Limit repeat
      // queries, and return to system resolution if the cached route goes stale.
      refreshAt = Date.now() + (addresses.length ? 20_000 : 4_000);
    }
    if (!addresses.length) return false;
    return verifyAddress(hostname, addresses[attempt++ % addresses.length], expected).catch(() => false);
  };
}
