"use client";

import { isSilent, successMessage, toast } from "./toast";

/** Error shape from the API: { code, message, details } (design doc section 8). */
export class ApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
    readonly details?: unknown,
  ) {
    super(message);
  }

  /** Zod issues from VALIDATION_FAILED, keyed by the first path segment. */
  fieldErrors(): Record<string, string> {
    if (!Array.isArray(this.details)) return {};
    const out: Record<string, string> = {};
    for (const d of this.details as Array<{ path?: unknown[]; message?: string }>) {
      const key = String(d.path?.[0] ?? "");
      if (key && d.message && !out[key]) out[key] = d.message;
    }
    return out;
  }
}

let refreshing: Promise<boolean> | null = null;

/** One refresh at a time, however many requests hit 401 together. */
function refreshSession() {
  refreshing ??= fetch("/api/v1/auth/refresh", { method: "POST", credentials: "same-origin" })
    .then((r) => r.ok)
    .catch(() => false)
    .finally(() => {
      refreshing = null;
    });
  return refreshing;
}

async function sessionExpired() {
  await fetch("/api/v1/auth/logout", { method: "POST", credentials: "same-origin" }).catch(() => undefined);
  const next = window.location.pathname + window.location.search;
  // Full page load on purpose: clears the expired user's data from memory.
  // eslint-disable-next-line @next/next/no-location-assign-relative-destination
  window.location.assign(`/login?next=${encodeURIComponent(next)}`);
}

/**
 * Fired on window after any successful change (POST, PATCH, PUT, DELETE), so every list and counter on screen
 * fetches again: a badge or total updates as soon as someone acts, without reloading the page.
 */
export const DATA_CHANGED = "bmerc:data-changed";

interface Options {
  method?: "GET" | "POST" | "PATCH" | "PUT" | "DELETE";
  body?: unknown;
  /** The notice after a change: a message of its own, or false for none. By default one from the path. */
  toast?: string | false;
}

export const OFFLINE_MESSAGE = "No internet connection. Check your connection, then try again. Nothing was saved.";
/** A request that gets no answer in this time fails, so a button never spins forever. */
const TIMEOUT_MS = 30_000;

/** Calls the API through this origin. Refreshes the access token once on 401. */
export async function api<T>(path: string, opts: Options = {}, retried = false): Promise<T> {
  const method = opts.method ?? "GET";
  // Every change on the site says how it went (owner's request 2026-12-16), unless the call asks for quiet.
  const notify = method !== "GET" && opts.toast !== false && !isSilent(path);
  try {
    const out = await send<T>(path, opts, retried);
    if (notify && !retried) toast(opts.toast || successMessage(method, path) || "Saved");
    return out;
  } catch (e) {
    if (notify && !retried && !(e instanceof ApiError && e.status === 401)) toast(errorMessage(e), "error");
    throw e;
  }
}

async function send<T>(path: string, opts: Options, retried: boolean): Promise<T> {
  let res: Response;
  try {
    res = await fetch(`/api/v1${path}`, {
      method: opts.method ?? "GET",
      headers: opts.body === undefined ? undefined : { "Content-Type": "application/json" },
      body: opts.body === undefined ? undefined : JSON.stringify(opts.body),
      credentials: "same-origin",
      cache: "no-store",
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
  } catch {
    // No answer at all: offline, the server cannot be reached, or the timeout above.
    const offline = typeof navigator !== "undefined" && !navigator.onLine;
    throw new ApiError(0, "NETWORK", offline ? OFFLINE_MESSAGE : "The server did not answer. Check your connection, then try again.");
  }

  if (res.status === 401 && !retried && !path.startsWith("/auth/")) {
    if (await refreshSession()) return api<T>(path, opts, true);
    await sessionExpired();
    throw new ApiError(401, "UNAUTHORIZED", "Please log in again");
  }
  if (!res.ok) {
    const body = (await res.json().catch(() => ({}))) as { code?: string; message?: string; details?: unknown };
    throw new ApiError(res.status, body.code ?? "ERROR", body.message ?? res.statusText, body.details);
  }
  if ((opts.method ?? "GET") !== "GET" && !path.startsWith("/auth/") && typeof window !== "undefined") {
    // After this call's caller has its result (next tick), so its own navigation or reload goes first.
    setTimeout(() => window.dispatchEvent(new Event(DATA_CHANGED)), 0);
  }
  if (res.status === 204) return undefined as T;
  return (await res.json()) as T;
}

export const errorMessage = (e: unknown) =>
  e instanceof ApiError ? e.message : "Something went wrong. Check your connection and try again.";

/** Shown when a person was saved but their invite email did not go out. */
export const INVITE_EMAIL_FAILED =
  "Saved, but the invite email could not be sent. The email settings need fixing; after that, press Resend invite.";
