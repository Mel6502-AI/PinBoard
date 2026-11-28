import { spawn, type ChildProcessByStdio } from "node:child_process";
import type { Readable } from "node:stream";

export interface Relay {
  start(localUrl: string): Promise<string>;
  bindSession?(publicBaseUrl: string, token: string): boolean;
  stop(): Promise<void>;
}

export class CloudflareQuickTunnel implements Relay {
  private process: ChildProcessByStdio<null, Readable, Readable> | null = null;
  private publicBaseUrl: string | null = null;

  async start(localUrl: string) {
    if (this.process && this.publicBaseUrl) return this.publicBaseUrl;
    await this.stop();

    return new Promise<string>((resolve, reject) => {
      const child = spawn("cloudflared", ["tunnel", "--url", localUrl, "--no-autoupdate"], {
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
        const match = text.match(/https:\/\/[a-z0-9-]+\.trycloudflare\.com/i);
        if (match && !settled) {
          settled = true;
          clearTimeout(timeout);
          this.publicBaseUrl = match[0];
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
        this.process = null;
        this.publicBaseUrl = null;
        if (settled) return;
        settled = true;
        clearTimeout(timeout);
        reject(new Error(`relay_exited_${code ?? "unknown"}:${diagnostic}`));
      });
    });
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
