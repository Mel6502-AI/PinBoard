import { spawn, type ChildProcessByStdio } from "node:child_process";
import type { Readable } from "node:stream";
import { setTimeout as delay } from "node:timers/promises";
import { createTunnelProbe, readinessMarker } from "./tunnel-check.js";

export interface Relay {
  start(localUrl: string, network?: string): Promise<string>;
  networks?(): string[];
  verifySwitch?(): Promise<boolean>;
  bindSession?(publicBaseUrl: string, token: string): boolean;
  stop(): Promise<void>;
}

export class TunnelRateLimit extends Error {
  constructor(readonly retryAfter: number) {
    super("relay_rate_limited");
  }
}

export class CloudflareQuickTunnel implements Relay {
  constructor(private readonly executable = "cloudflared") {}

  private process: ChildProcessByStdio<null, Readable, Readable> | null = null;
  private publicBaseUrl: string | null = null;
  private retryAt = 0;
  verifySwitch?: () => Promise<boolean>;

  async start(localUrl: string) {
    if (this.process && this.publicBaseUrl) return this.publicBaseUrl;
    const wait = this.retryAt - Date.now();
    if (wait > 0) throw new TunnelRateLimit(Math.ceil(wait / 1000));
    await this.stop();

    const local = await readinessMarker(localUrl);
    if (!local) throw new Error("participant_unavailable");
    const base = await new Promise<string>((resolve, reject) => {
      const child = spawn(this.executable, ["tunnel", "--url", localUrl, "--no-autoupdate"], {
        windowsHide: true,
        stdio: ["ignore", "pipe", "pipe"],
      });
      this.process = child;
      let settled = false;
      let diagnostic = "";
      let rateLimited = false;
      const timeout = setTimeout(() => {
        if (settled) return;
        settled = true;
        child.kill("SIGTERM");
        reject(new Error("relay_start_timeout"));
      }, 30_000);
      const inspect = (chunk: Buffer) => {
        if (settled) return;
        const text = diagnostic + chunk.toString("utf8");
        if (/quick tunnel provisioning failed with status 429\b/i.test(text)) rateLimited = true;
        diagnostic = text.slice(-4000);
        if (rateLimited) return;
        const match = diagnostic.match(/https:\/\/(?!api\.)[a-z0-9-]+\.trycloudflare\.com\b/i);
        if (match && !settled) {
          settled = true;
          clearTimeout(timeout);
          resolve(match[0]);
        }
      };
      child.stdout.on("data", inspect);
      child.stderr.on("data", inspect);
      child.once("error", (error) => {
        if (settled) return;
        settled = true;
        clearTimeout(timeout);
        reject(error);
      });
      // The final error may still be buffered when the process exits.
      child.once("close", (code) => {
        if (this.process === child) {
          this.process = null;
          this.publicBaseUrl = null;
          this.verifySwitch = undefined;
        }
        if (settled) return;
        settled = true;
        clearTimeout(timeout);
        if (rateLimited) {
          // The helper does not expose Retry-After. This delay is PinBoard's
          // own backoff, not a prediction of the provider's reset time.
          this.retryAt = Date.now() + 60_000;
          reject(new TunnelRateLimit(60));
          return;
        }
        reject(new Error(`relay_exited_${code ?? "unknown"}`));
      });
    });
    // Cloudflare can print a hostname before the student server is reachable.
    // Only share it once the public route answers for this specific instance.
    const child = this.process;
    const until = Date.now() + 75_000;
    const probe = createTunnelProbe(base, local);
    let interval = 1000;
    while (child && this.process === child && Date.now() < until) {
      if (await probe() && this.process === child) {
        this.publicBaseUrl = base;
        this.verifySwitch = probe;
        return base;
      }
      await delay(interval);
      interval = Math.min(interval + 500, 3000);
    }
    if (this.process === child) await this.stop();
    throw new Error("relay_not_reachable");
  }

  bindSession(base: string) {
    return this.process !== null && this.process.exitCode === null && !this.process.killed && base === this.publicBaseUrl;
  }

  async stop() {
    const child = this.process;
    this.process = null;
    this.publicBaseUrl = null;
    this.verifySwitch = undefined;
    if (!child || child.killed) return;
    await new Promise<void>((resolve) => {
      const fallback = setTimeout(() => {
        child.kill("SIGKILL");
        resolve();
      }, 3000);
      child.once("exit", () => {
        clearTimeout(fallback);
        resolve();
      });
      child.kill("SIGTERM");
    });
  }
}
