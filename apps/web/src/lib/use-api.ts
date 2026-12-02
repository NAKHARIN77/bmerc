"use client";

import { useCallback, useEffect, useState } from "react";
import { api, ApiError, DATA_CHANGED } from "./api";

interface Result<T> {
  key: string;
  data?: T;
  error?: ApiError | Error;
}

/** How often an open page checks for changes made by other people. */
const POLL_MS = 30_000;

/**
 * GET a path and keep the result. Pass null to skip. `reload()` fetches again.
 * While reloading, the previous data stays on screen.
 * It also fetches again on its own: after any change made from this browser (DATA_CHANGED), when the tab
 * comes back into view, and every 30 seconds while the tab is visible, so counts and lists stay current.
 */
export function useApi<T>(path: string | null) {
  const [version, setVersion] = useState(0);
  const [result, setResult] = useState<Result<T> | null>(null);
  const key = path === null ? null : `${path}#${version}`;

  useEffect(() => {
    if (path === null || key === null) return;
    let live = true;
    api<T>(path)
      .then((data) => live && setResult({ key, data }))
      .catch((error: Error) => live && setResult((prev) => ({ key, data: prev?.data, error })));
    return () => {
      live = false;
    };
  }, [path, key]);

  const reload = useCallback(() => setVersion((v) => v + 1), []);

  useEffect(() => {
    if (path === null) return;
    const again = () => setVersion((v) => v + 1);
    const onVisible = () => document.visibilityState === "visible" && again();
    const timer = setInterval(() => document.visibilityState === "visible" && again(), POLL_MS);
    window.addEventListener(DATA_CHANGED, again);
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      clearInterval(timer);
      window.removeEventListener(DATA_CHANGED, again);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [path]);
  // A failed background refresh while offline keeps what is on screen (the shell shows an offline notice)
  // instead of swapping the page for an error box.
  const err = result?.key === key ? (result?.error ?? null) : null;
  const keepScreen = err instanceof ApiError && err.code === "NETWORK" && result?.data !== undefined;
  return {
    data: result?.data,
    error: keepScreen ? null : err,
    loading: key !== null && result?.key !== key,
    reload,
  };
}
