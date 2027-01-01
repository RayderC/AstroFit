"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { setReachable } from "./net";

export class ApiError extends Error {
  constructor(public status: number, message: string) { super(message); }
}

/**
 * Gives up after `ms`, even if the browser never settles the request. A connection that drops at the wrong moment
 * hang, and one request that never ends would stop all later retries.
 */
function within<T>(ms: number | undefined, run: (signal?: AbortSignal) => Promise<T>): Promise<T> {
  if (!ms) return run();
  const c = new AbortController();
  return new Promise<T>((resolve, reject) => {
    const t = setTimeout(() => { reject(new Error("Timed out")); c.abort(); }, ms);
    run(c.signal).then(resolve, reject).finally(() => clearTimeout(t));
  });
}

export async function api<T = any>(url: string, opts: { method?: string; body?: unknown; raw?: string; timeoutMs?: number } = {}): Promise<T> {
  const headers: Record<string, string> = { "X-Time-Zone": Intl.DateTimeFormat().resolvedOptions().timeZone ?? "" };
  if (opts.raw !== undefined) headers["Content-Type"] = "text/plain";
  else if (opts.body !== undefined) headers["Content-Type"] = "application/json";
  let res: Response;
  try { res = await within(opts.timeoutMs, signal => fetch(url, {
    method: opts.method ?? (opts.body !== undefined || opts.raw !== undefined ? "POST" : "GET"),
    headers,
    body: opts.raw ?? (opts.body !== undefined ? JSON.stringify(opts.body) : undefined),
    signal,
  })); }
  catch { setReachable(false); throw new ApiError(0, "Can't reach AstroFit. Check your connection."); }
  // 502-504 and Cloudflare's 52x/530 come from whatever is in front of the app, so the app itself is out of reach.
  setReachable(!(res.status >= 502 && res.status <= 504) && !(res.status >= 520 && res.status <= 530));
  if (res.status === 401 && typeof window !== "undefined") {
    window.location.href = "/login";
  }
  const data = await within(opts.timeoutMs, () => res.json()).catch(() => ({}));
  if (!res.ok) throw new ApiError(res.status, data?.message || `Request failed (${res.status})`);
  return data as T;
}

/** Tiny data hook: fetches on mount / url change, exposes reload and local mutate. `saved` fills in with no connection. */
export function useApi<T>(url: string | null, saved?: () => T | null | undefined) {
  const [data, setData] = useState<T | undefined>(undefined);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(!!url);
  const seq = useRef(0);
  const savedRef = useRef(saved);
  savedRef.current = saved;

  const reload = useCallback(async () => {
    if (!url) return;
    const n = ++seq.current;
    setLoading(true);
    try {
      const d = await api<T>(url);
      if (n === seq.current) { setData(d); setError(null); }
    } catch (e) {
      if (n !== seq.current) return;
      const copy = (e as ApiError).status === 0 || (e as ApiError).status >= 502 ? savedRef.current?.() : null;
      if (copy != null) setData(copy);
      else setError((e as Error).message);
    } finally {
      if (n === seq.current) setLoading(false);
    }
  }, [url]);

  useEffect(() => { reload(); }, [reload]);

  return { data, error, loading, reload, setData };
}

/** Parse a user-typed number; empty → null. */
export function parseNum(v: string): number | null {
  if (v.trim() === "") return null;
  const n = Number(v.replace(",", "."));
  return isFinite(n) ? n : null;
}

export function fmtDate(iso: string, opts: Intl.DateTimeFormatOptions = { month: "short", day: "numeric", year: "numeric" }) {
  // A bare YYYY-MM-DD parses as UTC midnight, which is the previous day west of Greenwich.
  return new Date(iso.length === 10 ? `${iso}T12:00:00` : iso).toLocaleDateString(undefined, opts);
}

export function fmtTime(iso: string) {
  return new Date(iso).toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" });
}

/** YYYY-MM-DD in the viewer's local time zone. */
export function localDay(d: Date = new Date()) {
  const p = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}
