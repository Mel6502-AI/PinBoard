import { isIP } from "node:net";
import { setTimeout as delay } from "node:timers/promises";
import type { Relay } from "./relay.js";
import { createSecret } from "./security.js";

const participantOrigin = "http://127.0.0.1:4311";
const productionOrigin = "https://melvynkui.com";

type Job = {
  id: string;
  method: string;
  path: string;
  body: string;
  authorization?: string;
  contentType?: string;
  client?: string;
};

export class SiteRelay implements Relay {
  private active?: { controller: AbortController; route: string; token?: string };
  private readonly origin: string;

  constructor(private readonly key: string, origin = productionOrigin, private readonly localOrigin = participantOrigin) {
    const target = new URL(origin);
    if (target.origin !== productionOrigin && !(target.protocol === "http:" && target.hostname === "127.0.0.1")) {
      throw new Error("Invalid SharedBoard website origin.");
    }
    if (!/^[a-f0-9]{64}$/.test(key)) throw new Error("Invalid SharedBoard live key.");
    this.origin = target.origin;
  }

  async start(localUrl: string) {
    if (localUrl !== this.localOrigin) throw new Error("Only the participant server can be published.");
    if (this.active) {
      const response = await this.connect(this.active.route, "HEAD", this.active.controller.signal);
      if (response.status !== 204) throw new Error("Website relay could not authenticate.");
      return this.publicUrl(this.active.route);
    }
    const active = { controller: new AbortController(), route: createSecret(18) };
    this.active = active;
    try {
      const response = await this.connect(active.route, "HEAD", active.controller.signal);
      if (response.status !== 204) throw new Error("Website relay could not authenticate.");
      void this.pull(active);
      return this.publicUrl(active.route);
    } catch (error) {
      if (this.active === active) await this.stop();
      throw error;
    }
  }

  bindSession(publicBaseUrl: string, token: string) {
    if (!this.active || publicBaseUrl !== this.publicUrl(this.active.route)) return false;
    this.active.token = token;
    return true;
  }

  async stop() {
    const active = this.active;
    active?.controller.abort();
    this.active = undefined;
    if (active) await this.connect(active.route, "DELETE", AbortSignal.timeout(1800)).catch(() => undefined);
  }

  private publicUrl(route: string) {
    return this.origin + "/sharedboard/live/" + route;
  }

  private connect(route: string, method: string, signal: AbortSignal, body?: string) {
    return fetch(this.origin + "/sharedboard/connect/" + route, {
      method, body, redirect: "error",
      headers: { Authorization: "Bearer " + this.key, ...(body && { "Content-Type": "application/json" }) },
      signal: AbortSignal.any([signal, AbortSignal.timeout(method === "GET" ? 19000 : 6500)]),
    });
  }

  private async pull(active: NonNullable<SiteRelay["active"]>) {
    const signal = active.controller.signal;
    while (!signal.aborted) {
      try {
        const response = await this.connect(active.route, "GET", signal);
        if (!response.ok) throw new Error("Website relay unavailable.");
        const jobs = await response.json() as Job[];
        if (!Array.isArray(jobs) || jobs.length > 16) throw new Error("Invalid website relay message.");
        await Promise.all(jobs.map(async (job) => {
          const result = await this.forward(job, active.token, signal).catch(() => ({
            status: 502, contentType: "application/json", body: '{"error":"participant_server_unavailable"}',
          }));
          const accepted = await this.connect(active.route, "POST", signal, JSON.stringify({ id: job.id, ...result }));
          if (accepted.status !== 204) throw new Error("Website relay could not return the result.");
        }));
      } catch {
        if (!signal.aborted) await delay(800, undefined, { signal }).catch(() => undefined);
      }
    }
  }

  private async forward(job: Job, token: string | undefined, signal: AbortSignal) {
    const apiBase = "/api/sessions/" + token;
    const allowed = token && (
      (job.method === "GET" && (job.path === "/join/" + token ||
        job.path === apiBase || job.path === apiBase + "/me" || /^\/assets\/[\w-]+\.(?:css|js)$/.test(job.path))) ||
      (job.method === "POST" && [apiBase + "/join", apiBase + "/brainstorm"].includes(job.path)) ||
      (job.method === "PUT" && job.path === apiBase + "/mcq")
    );
    if (!allowed) return { status: 404, contentType: "application/json", body: '{"error":"not_found"}' };
    const headers = new Headers();
    if (job.contentType) headers.set("Content-Type", job.contentType);
    if (job.authorization) headers.set("Authorization", job.authorization);
    if (job.client && isIP(job.client)) headers.set("CF-Connecting-IP", job.client);
    const local = await fetch(this.localOrigin + job.path, {
      method: job.method, headers,
      body: job.method === "GET" ? undefined : job.body, redirect: "error",
      signal: AbortSignal.any([signal, AbortSignal.timeout(4500)]),
    });
    const body = await local.text();
    if (body.length > 600_000) throw new Error("Response too large.");
    return { status: local.status, contentType: local.headers.get("Content-Type"), body };
  }
}
