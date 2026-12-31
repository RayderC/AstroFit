// Runs, rides and other cardio coming in from outside: GPX/TCX/FIT files (including a Strava archive),
// iPhone Health exports, and the Strava API. Everything ends up as a finished session with one cardio block.
import zlib from "zlib";
import FitParser from "fit-file-parser";
import { localStamp, safeTz } from "./tz";
import { db } from "./db";
import { haversine, type RoutePoint } from "./geo";

export type Incoming = {
  /** When it started, as an ISO string. */
  start: string;
  elapsedS: number;
  movingS?: number | null;
  distanceM?: number | null;
  elevationM?: number | null;
  avgHr?: number | null;
  calories?: number | null;
  /** What kind of activity, in whatever words the source uses: "Run", "Outdoor Cycling", "running"… */
  kind: string;
  name?: string | null;
  notes?: string | null;
  route?: RoutePoint[] | null;
};

export type ImportResult = { imported: boolean; reason?: "duplicate" | "strength" | "empty"; sessionId?: number };

// ── Kinds ────────────────────────────────────────────────────────────────────

/** Lifting stays in AstroFit, so these are left out. */
export function isStrength(kind: string) {
  return /weight|strength|lift|crossfit|functional/i.test(kind);
}

/** The AstroFit activity name for a source's label. Falls back to the label itself, tidied up. */
export function activityNameFor(kind: string): string {
  const k = kind.replace(/([a-z])([A-Z])/g, "$1 $2").toLowerCase().replace(/[_-]/g, " ");
  const indoor = /indoor|treadmill|virtual|trainer|stationary|spin/.test(k);
  if (/run|jog/.test(k)) return indoor ? "Treadmill" : "Running";
  if (/hik/.test(k)) return "Hiking";
  if (/walk/.test(k)) return "Walking";
  if (/cycl|ride|bik/.test(k)) return indoor ? "Stationary Bike" : "Cycling";
  if (/row/.test(k)) return "Rowing";
  if (/swim/.test(k)) return "Swimming";
  if (/elliptical/.test(k)) return "Elliptical";
  if (/stair/.test(k)) return "Stair Climber";
  if (/hiit|high intensity/.test(k)) return "HIIT";
  const tidy = kind.replace(/([a-z])([A-Z])/g, "$1 $2").replace(/[_-]+/g, " ").trim();
  return tidy ? tidy[0].toUpperCase() + tidy.slice(1) : "Workout";
}

function activityTypeId(userId: number, name: string, hasDistance: boolean): number {
  const found = db.prepare("SELECT id FROM activity_types WHERE name = ? COLLATE NOCASE AND (is_builtin = 1 OR created_by = ?) ORDER BY is_builtin DESC LIMIT 1")
    .get(name, userId) as { id: number } | undefined;
  if (found) return found.id;
  return Number(db.prepare("INSERT INTO activity_types (name, has_distance, icon, is_builtin, created_by) VALUES (?, ?, 'other', 0, ?)")
    .run(name, hasDistance ? 1 : 0, userId).lastInsertRowid);
}

function defaultName(start: string, activity: string, tz?: string | null) {
  const h = Number(localStamp(start, safeTz(tz)).slice(11, 13));
  const part = h < 11 ? "Morning" : h < 16 ? "Afternoon" : "Evening";
  const noun: Record<string, string> = { Running: "Run", Treadmill: "Treadmill Run", Walking: "Walk", Hiking: "Hike", Cycling: "Ride", "Stationary Bike": "Ride", Swimming: "Swim", Rowing: "Row" };
  return `${part} ${noun[activity] ?? activity}`;
}

// ── Saving ───────────────────────────────────────────────────────────────────

/**
 * Saves one activity. Skips it when the same source already sent it, or when any cardio workout started within
 * two minutes of it: the same run often arrives twice (from Strava and from iPhone Health, say).
 */
export function saveIncoming(userId: number, source: string, sourceKey: string, a: Incoming, tz?: string | null): ImportResult {
  if (isStrength(a.kind)) return { imported: false, reason: "strength" };
  const startMs = Date.parse(a.start);
  if (!Number.isFinite(startMs) || !(a.elapsedS > 0)) return { imported: false, reason: "empty" };
  const start = new Date(startMs).toISOString();

  return db.transaction((): ImportResult => {
    if (db.prepare("SELECT 1 FROM sessions WHERE user_id = ? AND source = ? AND source_key = ?").get(userId, source, sourceKey)) {
      return { imported: false, reason: "duplicate" };
    }
    const near = db.prepare(`SELECT 1 FROM sessions s JOIN blocks b ON b.session_id = s.id AND b.kind = 'cardio'
      WHERE s.user_id = ? AND s.started_at BETWEEN ? AND ? LIMIT 1`)
      .get(userId, new Date(startMs - 120_000).toISOString(), new Date(startMs + 120_000).toISOString());
    if (near) return { imported: false, reason: "duplicate" };

    const activity = activityNameFor(a.kind);
    const typeId = activityTypeId(userId, activity, !!a.distanceM);
    const moving = a.movingS && a.movingS > 0 ? Math.min(a.movingS, a.elapsedS) : a.elapsedS;
    const ended = new Date(startMs + a.elapsedS * 1000).toISOString();
    const sid = Number(db.prepare(`INSERT INTO sessions (user_id, name, started_at, ended_at, paused_s, notes, source, source_key)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?)`).run(userId, (a.name?.trim() || defaultName(start, activity, tz)).slice(0, 100), start, ended,
      Math.round(a.elapsedS - moving), a.notes?.slice(0, 2000) || null, source, sourceKey).lastInsertRowid);
    const bid = Number(db.prepare("INSERT INTO blocks (session_id, kind, position, activity_type_id) VALUES (?, 'cardio', 0, ?)").run(sid, typeId).lastInsertRowid);
    const route = a.route && a.route.length > 1 ? thin(a.route) : null;
    db.prepare("INSERT INTO cardio (block_id, duration_s, distance_m, elevation_m, avg_hr, calories, route, done) VALUES (?, ?, ?, ?, ?, ?, ?, 1)")
      .run(bid, Math.round(moving), a.distanceM ? Math.round(a.distanceM * 10) / 10 : null, a.elevationM ? Math.round(a.elevationM) : null,
        a.avgHr ? Math.round(a.avgHr) : null, a.calories ? Math.round(a.calories) : null, route ? JSON.stringify(route) : null);
    return { imported: true, sessionId: sid };
  })();
}

/** About one point every 5 seconds is plenty for the map and splits, and keeps the row small. */
export function thin(route: RoutePoint[]): RoutePoint[] {
  const out: RoutePoint[] = [];
  let last = -Infinity;
  route.forEach((p, i) => {
    if (p[2] - last < 5000 && i !== route.length - 1) return;
    out.push([Math.round(p[0] * 1e6) / 1e6, Math.round(p[1] * 1e6) / 1e6, p[2]]);
    last = p[2];
  });
  return out;
}

const routeDistance = (r: RoutePoint[]) => r.reduce((d, p, i) => (i ? d + haversine([r[i - 1][0], r[i - 1][1]], [p[0], p[1]]) : 0), 0);

// ── Files ────────────────────────────────────────────────────────────────────

const tag = (xml: string, name: string) => xml.match(new RegExp(`<(?:\\w+:)?${name}\\b[^>]*>([\\s\\S]*?)</(?:\\w+:)?${name}>`))?.[1]?.trim();
const unescape = (s: string) => s.replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, "$1").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&#39;|&apos;/g, "'").replace(/&amp;/g, "&");

function fromPoints(pts: { lat?: number; lon?: number; t: number; ele?: number; hr?: number }[]) {
  const timed = pts.filter(p => Number.isFinite(p.t)).sort((a, b) => a.t - b.t);
  if (timed.length < 2) throw new Error("This file has no timed points, so there's nothing to import.");
  const route: RoutePoint[] = timed.filter(p => Number.isFinite(p.lat) && Number.isFinite(p.lon)).map(p => [p.lat!, p.lon!, p.t]);
  let climb = 0;
  for (let i = 1; i < timed.length; i++) {
    const a = timed[i - 1].ele, b = timed[i].ele;
    if (a != null && b != null && b - a > 0.5) climb += b - a; // ignore GPS altitude jitter
  }
  const hrs = timed.map(p => p.hr).filter((h): h is number => !!h && h > 30 && h < 250);
  return {
    start: new Date(timed[0].t).toISOString(),
    elapsedS: Math.round((timed[timed.length - 1].t - timed[0].t) / 1000),
    route: route.length > 1 ? route : null,
    distanceM: route.length > 1 ? routeDistance(route) : null,
    elevationM: climb || null,
    avgHr: hrs.length ? hrs.reduce((a, b) => a + b, 0) / hrs.length : null,
  };
}

function parseGpx(xml: string): Incoming {
  const pts = [...xml.matchAll(/<(?:\w+:)?trkpt\b([^>]*)>([\s\S]*?)<\/(?:\w+:)?trkpt>/g)].map(m => {
    const lat = Number(m[1].match(/lat="([^"]+)"/)?.[1]), lon = Number(m[1].match(/lon="([^"]+)"/)?.[1]);
    const body = m[2];
    return { lat, lon, t: Date.parse(tag(body, "time") ?? ""), ele: Number(tag(body, "ele")) || undefined, hr: Number(tag(body, "hr")) || undefined };
  });
  const base = fromPoints(pts);
  const trk = tag(xml, "trk") ?? "";
  return { ...base, kind: tag(trk, "type") ?? "Run", name: tag(trk, "name") ? unescape(tag(trk, "name")!) : null };
}

function parseTcx(xml: string): Incoming {
  const sport = xml.match(/<Activity\b[^>]*Sport="([^"]+)"/)?.[1] ?? "Running";
  const pts = [...xml.matchAll(/<Trackpoint>([\s\S]*?)<\/Trackpoint>/g)].map(m => {
    const b = m[1];
    return { lat: Number(tag(b, "LatitudeDegrees")), lon: Number(tag(b, "LongitudeDegrees")), t: Date.parse(tag(b, "Time") ?? ""),
      ele: Number(tag(b, "AltitudeMeters")) || undefined, hr: Number(tag(tag(b, "HeartRateBpm") ?? "", "Value")) || undefined,
      dist: Number(tag(b, "DistanceMeters")) || undefined };
  });
  const base = fromPoints(pts);
  const laps = [...xml.matchAll(/<Lap\b[^>]*>([\s\S]*?)<\/Lap>/g)].map(m => m[1]);
  const lapSum = (name: string) => laps.reduce((a, l) => a + (Number(tag(l.replace(/<Track>[\s\S]*<\/Track>/, ""), name)) || 0), 0);
  const lastDist = [...pts].reverse().find(p => p.dist)?.dist;
  return {
    ...base, kind: sport,
    movingS: lapSum("TotalTimeSeconds") || null,
    distanceM: lapSum("DistanceMeters") || lastDist || base.distanceM,
    calories: lapSum("Calories") || null,
    notes: tag(xml, "Notes") ? unescape(tag(xml, "Notes")!) : null,
  };
}

async function parseFit(buf: Buffer): Promise<Incoming> {
  const fit = await new FitParser({ force: true, lengthUnit: "m", speedUnit: "m/s", mode: "list" })
    .parseAsync(buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength) as ArrayBuffer);
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const s = (fit.sessions?.[0] ?? {}) as any;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const records = (fit.records ?? []) as any[];
  const pts = records.map(r => ({
    lat: r.position_lat, lon: r.position_long, t: r.timestamp ? new Date(r.timestamp).getTime() : NaN,
    ele: r.enhanced_altitude ?? r.altitude, hr: r.heart_rate,
  }));
  let base: ReturnType<typeof fromPoints> | null = null;
  try { base = fromPoints(pts); } catch { /* summary-only file (treadmill, pool swim) */ }
  const start = s.start_time ? new Date(s.start_time).toISOString() : base?.start;
  const elapsed = s.total_elapsed_time ?? base?.elapsedS;
  if (!start || !elapsed) throw new Error("This FIT file has no activity in it.");
  return {
    start, elapsedS: Math.round(elapsed),
    movingS: s.total_timer_time ? Math.round(s.total_timer_time) : null,
    distanceM: s.total_distance ?? base?.distanceM ?? null,
    elevationM: s.total_ascent ?? base?.elevationM ?? null,
    avgHr: s.avg_heart_rate ?? base?.avgHr ?? null,
    calories: s.total_calories ?? null,
    kind: [s.sub_sport && s.sub_sport !== "generic" ? s.sub_sport : "", s.sport ?? "running"].join(" ").trim(),
    route: base?.route ?? null,
  };
}

/** Reads a GPX, TCX or FIT file, gzipped or not (a Strava archive has both). */
export async function parseActivityFile(fileName: string, bytes: Buffer): Promise<Incoming> {
  let name = fileName.toLowerCase();
  if (name.endsWith(".gz") || (bytes[0] === 0x1f && bytes[1] === 0x8b)) {
    bytes = zlib.gunzipSync(bytes, { maxOutputLength: 200 * 1024 * 1024 });
    name = name.replace(/\.gz$/, "");
  }
  // FIT files say ".FIT" at byte 8, whatever they're called.
  if (name.endsWith(".fit") || bytes.subarray(8, 12).toString("latin1") === ".FIT") return parseFit(bytes);
  const text = bytes.toString("utf8").replace(/^﻿/, "").trimStart();
  if (name.endsWith(".tcx") || /<TrainingCenterDatabase/i.test(text.slice(0, 2000))) return parseTcx(text);
  if (name.endsWith(".gpx") || /<gpx/i.test(text.slice(0, 2000))) return parseGpx(text);
  throw new Error("That isn't a GPX, TCX or FIT file.");
}
