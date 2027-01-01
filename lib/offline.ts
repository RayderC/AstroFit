"use client";

// Workouts keep working with no connection. Each open workout has a copy on the phone plus the changes the server
// hasn't confirmed yet. Changes show right away, and are sent in order as soon as the server answers.
import { useCallback, useEffect, useState, useSyncExternalStore } from "react";
import { api, ApiError } from "./client";
import { isReachable, onReachable, setReachable } from "./net";
import { addToQueue, applyOp, keepLocalIds, needsFresh, type LocalIds, type Op, type OpBody } from "./workoutOps";
import type { PetResult } from "./pets";
import type { OfflineKit, RecordHit, SessionDTO, SessionSummary } from "./types";

export type FinishResult = { summary: SessionSummary; records: RecordHit[]; pet?: PetResult | null };
type SyncReply = { session?: SessionDTO; ids: LocalIds; problems: string[]; finish?: FinishResult };
type Saved = {
  session: SessionDTO;
  queue: Op[];
  ids: LocalIds;
  /** The server knows more than this copy (previous sets, suggestions), so fetch it once everything is sent. */
  fresh: boolean;
};

const BATCH = 200;
const PREFIX = "astrofit-w-";
let uid = 0;
const mem = new Map<number, Saved>(); // used when the browser won't store anything, and for finished workouts
const results = new Map<number, FinishResult>();
const problems = new Map<number, string>();
const gone = new Set<number>();
const sending = new Map<number, Promise<void>>();
const sendingKeys = new Set<string>();
const subs = new Set<() => void>();
let version = 0;
let storageFull = false;

function changed() { version++; subs.forEach(f => f()); }
const subscribe = (f: () => void) => { subs.add(f); return () => { subs.delete(f); }; };
const getVersion = () => version;
const keyOf = (id: number) => `${PREFIX}${uid}-${id}`;

function getItem<T>(key: string): T | null {
  try { return JSON.parse(localStorage.getItem(key) ?? "null") as T | null; } catch { return null; }
}
function setItem(key: string, v: unknown) {
  try { localStorage.setItem(key, JSON.stringify(v)); return true; } catch { return false; }
}
function removeItem(key: string) { try { localStorage.removeItem(key); } catch { /* storage unavailable */ } }

const cached = new Map<string, { raw: string; value: Saved }>();
/** Reads storage every time, so a second tab's changes are never written over. Parsing only happens when it changed. */
function read(id: number): Saved | null {
  if (!uid) return null;
  let raw: string | null = null;
  try { raw = localStorage.getItem(keyOf(id)); } catch { /* storage unavailable */ }
  if (raw) {
    const hit = cached.get(keyOf(id));
    if (hit?.raw === raw) return hit.value;
    try {
      const value = JSON.parse(raw) as Saved;
      cached.set(keyOf(id), { raw, value });
      return value;
    } catch { /* fall through to memory */ }
  }
  return mem.get(id) ?? null;
}

function write(id: number, w: Saved) {
  mem.set(id, w);
  // A finished workout is on the server, so only its unsent changes are worth keeping.
  if (w.session.endedAt && !w.queue.length) { removeItem(keyOf(id)); cached.delete(keyOf(id)); }
  else {
    const raw = JSON.stringify(w);
    try { localStorage.setItem(keyOf(id), raw); cached.set(keyOf(id), { raw, value: w }); storageFull = false; }
    catch { removeItem(keyOf(id)); cached.delete(keyOf(id)); storageFull = true; }
  }
  changed();
}

function forget(id: number) {
  removeItem(keyOf(id));
  cached.delete(keyOf(id));
  mem.delete(id);
}

function savedIds(): number[] {
  const ids = new Set<number>(mem.keys());
  const mine = `${PREFIX}${uid}-`;
  try {
    for (let i = 0; i < localStorage.length; i++) {
      const k = localStorage.key(i);
      if (k?.startsWith(mine)) ids.add(Number(k.slice(mine.length)));
    }
  } catch { /* storage unavailable */ }
  return [...ids];
}

// ── Sending ──

/** Randomness that also works on a plain http:// address, where crypto.randomUUID doesn't exist. */
const newKey = () => Array.from(crypto.getRandomValues(new Uint8Array(12)), b => b.toString(16).padStart(2, "0")).join("");

/** Makes a change: shown now, saved on the phone, and sent. */
export function act(id: number, body: OpBody) {
  const w = read(id);
  if (!w) return;
  const op = { ...body, key: newKey(), at: Date.now() } as Op;
  problems.delete(id);
  write(id, {
    ...w, session: applyOp(w.session, op, readKit()), queue: addToQueue(w.queue, op, k => sendingKeys.has(k)), fresh: w.fresh || needsFresh(op),
  });
  void flush(id);
}

/** Sends what's waiting for one workout. Resolves when it's all sent, or when the server can't be reached. */
export function flush(id: number): Promise<void> {
  const busy = sending.get(id);
  if (busy) return busy;
  const p = send(id).finally(() => { sending.delete(id); changed(); });
  sending.set(id, p);
  return p;
}

async function send(id: number) {
  for (;;) {
    const w = read(id);
    if (!w?.queue.length) return;
    const batch = w.queue.slice(0, BATCH);
    const keys = new Set(batch.map(o => o.key));
    keys.forEach(k => sendingKeys.add(k));
    let r: SyncReply;
    try {
      r = await api<SyncReply>(`/api/sessions/${id}/sync`, { body: { ops: batch, now: Date.now(), full: w.fresh && batch.length === w.queue.length }, timeoutMs: 10_000 });
    } catch (e) {
      const status = e instanceof ApiError ? e.status : 0;
      if (status === 404) {
        // Deleted on another device. There's nothing left to save these to.
        gone.add(id);
        forget(id);
      } else if (status >= 400 && status < 500 && status !== 401 && status !== 429) problems.set(id, (e as Error).message);
      return;
    } finally { keys.forEach(k => sendingKeys.delete(k)); }
    // Cut off halfway, or answered by something that isn't AstroFit (a Wi-Fi sign-in page).
    if (!r.ids || !Array.isArray(r.problems)) { setReachable(false); return; }

    if (r.finish) results.set(id, r.finish);
    if (r.problems.length) problems.set(id, r.problems[0]);
    const now = read(id);
    if (!now) return;
    const queue = now.queue.filter(o => !keys.has(o.key));
    // Newer changes are waiting: keep showing them, and take the server's copy once they're in too.
    const take = !queue.length && !!r.session;
    write(id, {
      session: take ? keepLocalIds(r.session!, r.ids) : now.session,
      queue, ids: r.ids,
      fresh: take ? false : now.fresh || r.problems.length > 0,
    });
  }
}

export async function flushAll() {
  await Promise.all(savedIds().filter(id => read(id)?.queue.length).map(flush));
}

export const pendingCount = () => savedIds().reduce((n, id) => n + (read(id)?.queue.length ?? 0), 0);

// ── What else the phone keeps ──

const kitKey = () => `astrofit-kit-${uid}`;
let kit: { uid: number; value: OfflineKit } | null = null;
export function readKit(): OfflineKit | null {
  if (kit?.uid === uid) return kit.value;
  const value = getItem<OfflineKit>(kitKey());
  if (value) kit = { uid, value };
  return value;
}
export async function refreshKit() {
  const value = await api<OfflineKit>("/api/offline", { timeoutMs: 20_000 });
  kit = { uid, value };
  setItem(kitKey(), value);
  return value;
}

/** Saves a page and everything it loads, so it opens with no connection even after the phone closes the app. */
export async function keepPage(path: string) {
  try {
    if (!("caches" in window) || !navigator.serviceWorker?.controller) return;
    const name = (await caches.keys()).find(k => k.startsWith("astrofit-"));
    if (!name) return;
    const cache = await caches.open(name);
    const res = await fetch(path, { headers: { Accept: "text/html" } });
    if (!res.ok || res.redirected) return;
    const html = await res.clone().text();
    await cache.put(path, res);
    const files = new Set(html.match(/\/_next\/static\/[^"'\\\s)]+/g) ?? []);
    await Promise.all([...files].map(async f => { if (!(await cache.match(f, { ignoreVary: true }))) await cache.add(f); }));
  } catch { /* next time */ }
}

type Active = { id: number; name: string } | null;
const ME = "astrofit-me";
export const savedMe = <T,>() => getItem<T>(ME);
export const saveMe = (me: unknown) => setItem(ME, me);

/** The workout in progress, by what this phone knows. */
export function localActive(server: Active | undefined): Active | undefined {
  if (!uid) return server;
  if (server) return read(server.id)?.session.endedAt ? null : server;
  if (server === null) return null;
  for (const id of savedIds()) { const w = read(id); if (w && !w.session.endedAt) return { id, name: w.session.name }; }
  return undefined;
}

/** Drops copies of workouts that were finished or deleted elsewhere. Anything with unsent changes stays. */
export function prune(activeId: number | null) {
  for (const id of savedIds()) if (id !== activeId && !mem.has(id) && !read(id)?.queue.length) forget(id);
}

export function setUser(id: number) {
  if (uid === id) return;
  uid = id;
  mem.clear();
  // Called while the layout renders, so tell everyone just after.
  queueMicrotask(() => { changed(); void flushAll(); });
}

/** Signing out takes everything off the phone. */
export function clearPhone() {
  for (const id of savedIds()) forget(id);
  removeItem(kitKey());
  removeItem(ME);
  kit = null;
  uid = 0;
}

// ── Hooks ──

/** Keeps trying while anything is unsent or the server is out of reach. Mounted once, in the app layout. */
export function useSyncLoop() {
  useEffect(() => {
    let wait = 4000, timer: ReturnType<typeof setTimeout> | undefined, stopped = false;
    const tick = async () => {
      // Whatever goes wrong here, there has to be a next time.
      try {
        if (document.visibilityState === "visible") {
          if (pendingCount()) await flushAll();
          else if (!isReachable()) await api("/api/me", { timeoutMs: 8000 });
        }
      } catch { /* still out of reach */ }
      if (stopped) return;
      clearTimeout(timer);
      wait = pendingCount() || !isReachable() ? Math.min(30_000, wait * 1.5) : 4000;
      timer = setTimeout(tick, wait);
    };
    const now = () => { clearTimeout(timer); wait = 4000; void tick(); };
    const visible = () => { if (document.visibilityState === "visible") now(); };
    const lost = () => setReachable(false);
    const other = (e: StorageEvent) => { if (e.key?.startsWith(PREFIX)) changed(); };
    const off = onReachable(() => { changed(); if (isReachable()) void flushAll(); });
    window.addEventListener("online", now);
    window.addEventListener("offline", lost);
    window.addEventListener("storage", other);
    document.addEventListener("visibilitychange", visible);
    timer = setTimeout(tick, wait);
    return () => {
      stopped = true; clearTimeout(timer); off();
      window.removeEventListener("online", now);
      window.removeEventListener("offline", lost);
      window.removeEventListener("storage", other);
      document.removeEventListener("visibilitychange", visible);
    };
  }, []);
}

const useVersion = () => useSyncExternalStore(subscribe, getVersion, () => 0);

/** What's unsent. `slow`: it's been waiting long enough to say so. */
export function usePending() {
  useVersion();
  const count = typeof window === "undefined" ? 0 : pendingCount();
  const [slow, setSlow] = useState(false);
  const waiting = count > 0;
  useEffect(() => {
    if (!waiting) return setSlow(false);
    const t = setTimeout(() => setSlow(true), 2500);
    return () => clearTimeout(t);
  }, [waiting]);
  return { count, slow: waiting && slow, storageFull };
}

/** One workout: the phone's copy right away, then the server's if nothing has been changed since. */
export function useWorkout(id: number) {
  useVersion();
  const [error, setError] = useState("");

  const load = useCallback(async () => {
    const before = version;
    try {
      if (read(id)?.queue.length) await flush(id);
      if (read(id)?.queue.length) return;
      const s = await api<SessionDTO>(`/api/sessions/${id}`, { timeoutMs: 15_000 });
      const w = read(id);
      if (w?.queue.length || (w && version !== before && sending.has(id))) return;
      const ids = w?.ids ?? { blocks: {}, sets: {} };
      write(id, { session: keepLocalIds(s, ids), queue: [], ids, fresh: false });
      setError("");
    } catch (e) {
      const status = e instanceof ApiError ? e.status : 0;
      if (status === 404) forget(id);
      if (status === 404 || !read(id)) setError((e as Error).message);
    }
  }, [id]);

  useEffect(() => { setError(""); void load(); }, [load]);

  return {
    s: read(id)?.session,
    error: gone.has(id) ? "This workout was deleted on another device" : error,
    problem: problems.get(id) ?? "",
    result: results.get(id) ?? null,
    act: useCallback((op: OpBody) => act(id, op), [id]),
    flush: useCallback(() => flush(id), [id]),
    forget: useCallback(() => forget(id), [id]),
  };
}
