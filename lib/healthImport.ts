// Workouts sent in from a phone by the Health Auto Export app (which includes the route). iPhone Shortcuts can't
// read workouts from Health, so that route was dropped, but a single workout object is still accepted.
// The phone proves who it is with a personal key made in Settings; only a hash of it is stored.
import crypto from "crypto";
import { db, nowIso } from "./db";
import { saveIncoming, type Incoming } from "./cardioImport";
import type { RoutePoint } from "./geo";

const hash = (k: string) => crypto.createHash("sha256").update(k).digest("hex");

export function keyStatus(userId: number) {
  const r = db.prepare("SELECT created_at, last_used FROM import_keys WHERE user_id = ?").get(userId) as { created_at: string; last_used: string | null } | undefined;
  return { exists: !!r, createdAt: r?.created_at ?? null, lastUsed: r?.last_used ?? null };
}

/** A new key (replacing any old one). This is the only time the key itself is shown. */
export function newKey(userId: number) {
  const key = "af_" + crypto.randomBytes(24).toString("base64url");
  db.prepare(`INSERT INTO import_keys (user_id, key_hash, created_at) VALUES (?, ?, ?)
    ON CONFLICT(user_id) DO UPDATE SET key_hash = excluded.key_hash, created_at = excluded.created_at, last_used = NULL`).run(userId, hash(key), nowIso());
  return key;
}

export const removeKey = (userId: number) => db.prepare("DELETE FROM import_keys WHERE user_id = ?").run(userId);

export function userForKey(key: string | null | undefined): number | null {
  if (!key || !key.startsWith("af_") || key.length > 100) return null;
  const r = db.prepare("SELECT k.user_id FROM import_keys k JOIN users u ON u.id = k.user_id WHERE k.key_hash = ? AND u.disabled = 0").get(hash(key)) as { user_id: number } | undefined;
  if (r) db.prepare("UPDATE import_keys SET last_used = ? WHERE user_id = ?").run(nowIso(), r.user_id);
  return r?.user_id ?? null;
}

// ── Reading what the phone sent ──────────────────────────────────────────────

type Qty = { qty?: number; units?: string } | number | string | null | undefined;
const num = (v: unknown) => (typeof v === "number" ? v : typeof v === "string" && v.trim() ? Number(v.replace(",", ".")) : NaN);
const qtyOf = (v: Qty) => (v && typeof v === "object" ? num(v.qty) : num(v));
const unitsOf = (v: Qty, fallback = "") => (v && typeof v === "object" && v.units ? v.units : fallback).toLowerCase();

const TO_M: Record<string, number> = { m: 1, km: 1000, mi: 1609.344, yd: 0.9144, ft: 0.3048 };
function meters(v: Qty, fallbackUnit = "m") {
  const n = qtyOf(v);
  if (!Number.isFinite(n) || n <= 0) return null;
  return n * (TO_M[unitsOf(v, fallbackUnit)] ?? 1);
}
function kcal(v: Qty) {
  const n = qtyOf(v);
  if (!Number.isFinite(n) || n <= 0) return null;
  return unitsOf(v, "kcal") === "kj" ? n / 4.184 : n;
}

/** "2026-12-05 18:30:00 -0800" (Health Auto Export), ISO, or anything Date can read. */
function when(v: unknown): number {
  if (typeof v === "number") return v > 1e12 ? v : v * 1000;
  if (typeof v !== "string") return NaN;
  const m = v.match(/^(\d{4}-\d\d-\d\d)[ T](\d\d:\d\d(?::\d\d(?:\.\d+)?)?)\s*([+-]\d\d):?(\d\d)$/);
  if (m) return Date.parse(`${m[1]}T${m[2]}${m[3]}:${m[4]}`);
  return Date.parse(v);
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function toIncoming(w: any): { key: string; a: Incoming } | null {
  if (!w || typeof w !== "object") return null; // one blank entry must not lose the rest
  const start = when(w.start ?? w.startDate ?? w.start_date);
  const end = when(w.end ?? w.endDate ?? w.end_date);
  const kind = String(w.name ?? w.type ?? w.workoutType ?? w.activity ?? "Run");
  let elapsed = num(w.durationS ?? w.duration_s);
  if (!Number.isFinite(elapsed)) {
    const d = qtyOf(w.duration);
    // Health Auto Export sends seconds; other senders may send minutes.
    elapsed = Number.isFinite(d) ? (unitsOf(w.duration, "s").startsWith("min") ? d * 60 : d) : NaN;
  }
  if (!Number.isFinite(elapsed) && Number.isFinite(end)) elapsed = (end - start) / 1000;
  if (!Number.isFinite(start) || !(elapsed > 0)) return null;

  const rawRoute = Array.isArray(w.route) ? w.route : Array.isArray(w.locations) ? w.locations : [];
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const route: RoutePoint[] = rawRoute.map((p: any) => [num(p.latitude ?? p.lat), num(p.longitude ?? p.lon ?? p.lng), when(p.timestamp ?? p.time ?? p.date)] as RoutePoint)
    .filter((p: RoutePoint) => p.every(Number.isFinite));

  const hr = qtyOf(w.avgHeartRate ?? w.heartRate?.avg ?? w.averageHeartRate ?? w.avgHr);
  const distanceM = num(w.distanceM) > 0 ? num(w.distanceM) : meters(w.distance, String(w.distanceUnit ?? "m"));
  const a: Incoming = {
    start: new Date(start).toISOString(),
    elapsedS: Math.round(elapsed),
    distanceM,
    elevationM: meters(w.elevationUp ?? w.elevation ?? w.elevationGain),
    avgHr: Number.isFinite(hr) && hr > 0 ? hr : null,
    calories: kcal(w.activeEnergyBurned ?? w.activeEnergy ?? w.calories),
    kind,
    route: route.length > 1 ? route : null,
  };
  return { key: String(w.id ?? `${a.start}|${kind}`).slice(0, 200), a };
}

/** Takes Health Auto Export's `{ data: { workouts: [...] } }`, or `{ workouts: [...] }`, or one workout. */
export function ingestHealth(userId: number, body: unknown) {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const b = body as any;
  const list: unknown[] = Array.isArray(b?.data?.workouts) ? b.data.workouts : Array.isArray(b?.workouts) ? b.workouts : Array.isArray(b) ? b : b ? [b] : [];
  let imported = 0, skipped = 0, unreadable = 0;
  for (const w of list.slice(0, 500)) {
    const x = toIncoming(w);
    if (!x) { unreadable++; continue; }
    if (saveIncoming(userId, "health", x.key, x.a).imported) imported++;
    else skipped++;
  }
  return { imported, skipped, unreadable };
}
