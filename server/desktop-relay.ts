import { createServer, type Server } from "node:http";
import { once } from "node:events";
import { networkInterfaces } from "node:os";
import type { Express } from "express";
import type { Relay } from "./relay.js";

// Never bind to all interfaces. Offer only private IPv4 adapters that exist
// now, and recheck the chosen adapter immediately before opening a listener.
export function privateAdapters() {
  return Object.values(networkInterfaces()).flatMap(rows => (rows ?? [])
    .filter(row => row.family === "IPv4" && !row.internal && /^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/.test(row.address))
    .map(row => row.address));
}

export class DesktopRelay implements Relay {
  private listener?: Server;
  private base?: string;
  private expiry?: NodeJS.Timeout;

  constructor(
    private readonly student: Express,
    private readonly tunnel: Relay,
    readonly networks = privateAdapters,
  ) {}

  async start(localUrl: string, network?: string) {
    if (network && !this.networks().includes(network)) throw new Error("network_unavailable");
    await this.stop();
    try {
      if (!network) this.base = await this.tunnel.start(localUrl);
      else {
        const server = this.listener = createServer((req, res) => {
          if (req.headers.host !== network + ":" + req.socket.localPort) {
            res.writeHead(403).end();
            return;
          }
          this.student(req, res);
        });
        server.listen(0, network);
        await once(server, "listening");
        const address = server.address();
        if (!address || typeof address === "string") throw new Error("network_unavailable");
        this.base = "http://" + network + ":" + address.port;
      }
      this.expireAfter(60_000); // Covers a cancelled or failed launch.
      return this.base;
    } catch (error) {
      await this.stop();
      throw error;
    }
  }

  private expireAfter(ms: number) {
    clearTimeout(this.expiry);
    this.expiry = setTimeout(() => void this.stop(), ms);
    this.expiry.unref();
  }

  async verifySwitch() {
    if (this.listener) {
      const address = this.listener.address();
      return this.listener.listening && !!address && typeof address !== "string" && this.networks().includes(address.address);
    }
    return !this.tunnel.verifySwitch || this.tunnel.verifySwitch();
  }

  bindSession(base: string, token: string) {
    if (this.base !== base) return false;
    if (!this.listener && this.tunnel.bindSession && !this.tunnel.bindSession(base, token)) return false;
    this.expireAfter(8 * 60 * 60 * 1000);
    return true;
  }

  async stop() {
    clearTimeout(this.expiry);
    this.base = undefined;
    const server = this.listener;
    this.listener = undefined;
    if (server) {
      await new Promise<void>(resolve => {
        server.close(() => resolve());
        server.closeAllConnections();
      });
    }
    await this.tunnel.stop();
  }
}
