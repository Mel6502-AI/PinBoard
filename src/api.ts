import { useCallback, useEffect, useState } from "react";
import type { BoardStyle } from "./board-style";

export type Activity = {
  id: string;
  type: "brainstorm" | "mcq";
  title: string;
  prompt: string;
  identityMode: "anonymous" | "nickname";
  state: "draft" | "open" | "closed";
  boardVisibility: "hidden" | "revealed";
  entryLimit: number | null;
  maxEntryLength: number | null;
  selectionMode: "single" | "multiple" | null;
  boardStyle: BoardStyle;
  hasVotes?: boolean;
  options?: Array<{ id: string; text: string; correct?: boolean }>;
};

export type Results = {
  joinedCount: number;
  respondedCount: number;
  rawResponseCount: number;
  frequencies?: Array<{ text: string; count: number }>;
  entries?: Array<{ id: string; text: string; hidden: boolean }>;
  options?: Array<{ id: string; text: string; count: number; percentage: number; correct: boolean }>;
  correctCount?: number;
  incorrectCount?: number;
};

export type LiveSession = { activityId: string; roundId: string; joinToken: string; joinUrl: string; qrDataUrl: string; expiresAt: string };
export type SessionRecord = { id: string; startedAt: string };

export function sessionDate(record: SessionRecord) {
  return new Date(record.startedAt).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "medium" });
}

export function resultsPath(activityId: string, roundId = "") {
  return `/api/activities/${activityId}/results` + (roundId ? "?round=" + encodeURIComponent(roundId) : "");
}

export class InternetLinkLimit extends Error {
  constructor(readonly seconds: number) {
    super("relay_rate_limited");
  }
}

export async function api<T>(path: string, options?: RequestInit): Promise<T> {
  const response = await fetch(path, options);
  if (!response.ok) {
    const message = await response.json().catch(() => ({ error: `HTTP ${response.status}` }));
    if (response.status === 429 && message.error === "relay_rate_limited") {
      throw new InternetLinkLimit(Number(response.headers.get("Retry-After")) || 60);
    }
    throw new Error(message.error ?? `HTTP ${response.status}`);
  }
  if (response.status === 204) return undefined as T;
  return response.json();
}

export function send<T>(path: string, body: unknown, method = "POST", token?: string) {
  return api<T>(path, {
    method,
    headers: { "Content-Type": "application/json", ...(token && { Authorization: "Bearer " + token }) },
    body: JSON.stringify(body),
  });
}

export function useResource<T>(path: string | null, interval = 0, token?: string | null, method: "GET" | "POST" = "GET") {
  const [value, setValue] = useState<{ path: string; data: T }>();
  const [error, setError] = useState("");
  const [version, update] = useState(0);
  const refresh = useCallback(() => update(v => v + 1), []);

  useEffect(() => {
    setError("");
    if (!path) return;
    const controller = new AbortController();
    let timer: number;
    async function load() {
      if (!path) return;
      try {
        const data = await api<T>(path, {
          method,
          headers: token ? { Authorization: "Bearer " + token } : {},
          signal: AbortSignal.any([controller.signal, AbortSignal.timeout(12000)]),
        });
        if (controller.signal.aborted) return;
        setValue({ path, data });
        setError("");
      } catch (reason) {
        if (controller.signal.aborted) return;
        const message = reason instanceof Error ? reason.message : "unavailable";
        setError(message);
        if (message === "session_not_available") return;
      }
      if (interval) timer = window.setTimeout(load, interval);
    }
    void load();
    return () => { controller.abort(); window.clearTimeout(timer); };
  }, [path, interval, version, token, method]);

  return {
    data: value && value.path === path ? value.data : undefined,
    loaded: value?.path === path,
    error,
    refresh,
  };
}

export function studioPath(id: string) {
  return "/studio?activity=" + encodeURIComponent(id);
}

export function activityType(type: string | null) {
  return type === "mcq" ? "Multiple choice" : "Brainstorm";
}

export const choiceLabel = (i: number) => String.fromCharCode(65 + i);
