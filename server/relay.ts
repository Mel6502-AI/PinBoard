import { spawn, type ChildProcessByStdio } from "node:child_process";
import type { Readable } from "node:stream";
import { setTimeout as delay } from "node:timers/promises";

export interface Relay {
  start(localUrl: string, network?: string): Promise<string>;
  networks?(): string[];
  bindSession?(publicBaseUrl: string, token: string): boolean;
  stop(): Promise<void>;
}

export async function readinessMarker(origin: string) {
  const response = await fetch(origin + "/api/ready", {
    redirect: "error", signal: AbortSignal.timeout(3500), cache: "no-store",
  });
  if (!response.ok || !response.headers.get("content-type")?.includes("application/json")) return null;
  const { marker } = await response.json() as { marker?: unknown };
  return typeof marker === "string" && marker.length === 22 ? marker : null;
}

export class CloudflareQuickTunnel implements Relay {
  constructor(private readonly executable = "cloudflared") {}

  private process: ChildProcessByStdio<null, Readable, Readable> | null = null;
  private publicBaseUrl: string | null = null;

  async start(localUrl: string) {
    if (this.process && this.publicBaseUrl) return this.publicBaseUrl;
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
      const timeout = setTimeout(() => {
        if (settled) return;
        settled = true;
        child.kill("SIGTERM");
        reject(new Error("relay_start_timeout"));
      }, 30_000);
      const inspect = (chunk: Buffer) => {
        const text = chunk.toString("utf8");
        diagnostic = `${diagnostic}${text}`.slice(-4000);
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
      child.once("exit", (code) => {
        if (this.process === child) {
          this.process = null;
          this.publicBaseUrl = null;
        }
        if (settled) return;
        settled = true;
        clearTimeout(timeout);
        reject(new Error(`relay_exited_${code ?? "unknown"}`));
      });
    });
    // Cloudflare can print a hostname before the student server is reachable.
    // Only share it once the public route answers for this specific instance.
    const child = this.process;
    const until = Date.now() + 25_000;
    while (child && this.process === child && Date.now() < until) {
      const marker = await readinessMarker(base).catch(() => null);
      if (marker === local && this.process === child) {
        this.publicBaseUrl = base;
        return base;
      }
      await delay(1000);
    }
    if (this.process === child) await this.stop();
    throw new Error("relay_not_reachable");
  }

  bindSession(base: string) {
    return this.process !== null && base === this.publicBaseUrl;
  }

  async stop() {
    const child = this.process;
    this.process = null;
    this.publicBaseUrl = null;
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
