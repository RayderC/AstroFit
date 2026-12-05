// Strava link. Each person connects their own Strava account from Settings (OAuth), using an API app
// an admin registers once. Activities come IN automatically (webhook, plus a catch-up sync), and workouts
// only go OUT when the person taps "Send to Strava" on that workout.
import crypto from "crypto";
import { db, nowIso } from "./db";
import { HttpError, bad, type UserRow } from "./api";
import { getSetting, keyHint, setSetting } from "./settings";
import { getSession, durationOf, ownSession } from "./repo/sessions";
import { fmtWeight, fmtDistance, fmtDuration } from "./units";
import type { RoutePoint } from "./geo";

const API = "https://www.strava.com/api/v3";
const SCOPE = "read,activity:read_all,activity:write";

// ── Config ───────────────────────────────────────────────────────────────────

export function stravaConfig(): { clientId: string; clientSecret: string; source: "env" | "app" } | null {
  if (process.env.STRAVA_CLIENT_ID && process.env.STRAVA_CLIENT_SECRET)
    return { clientId: process.env.STRAVA_CLIENT_ID, clientSecret: process.env.STRAVA_CLIENT_SECRET, source: "env" };
  const id = getSetting("strava_client_id"), secret = getSetting("strava_client_secret");
  return id && secret ? { clientId: id, clientSecret: secret, source: "app" } : null;
}

export function stravaStatus() {
  const c = stravaConfig();
  return {
    configured: !!c, source: c?.source ?? null, hint: keyHint(c?.clientSecret),
    clientId: c?.clientId ?? null,
    webhook: !!getSetting("strava_subscription_id"),
  };
}

export function saveStravaConfig(v: { clientId: string; clientSecret: string } | null) {
  if (!v) {
    for (const k of ["strava_client_id", "strava_client_secret", "strava_subscription_id", "strava_verify_token"]) setSetting(k, null);
    return;
  }
  if (!/^\d{1,12}$/.test(v.clientId)) throw bad("The Client ID is a number, like 123456.");
  if (!/^[0-9a-f]{40}$/i.test(v.clientSecret)) throw bad("The Client Secret is 40 letters and numbers. Tap Show on the Strava page and copy all of it.");
  setSetting("strava_client_id", v.clientId);
  setSetting("strava_client_secret", v.clientSecret);
}

function need() {
  const c = stravaConfig();
  if (!c) throw bad("Strava isn't set up on this server. Ask an admin to add it on the Admin page.");
  return c;
}

// ── Links and tokens ─────────────────────────────────────────────────────────

type LinkRow = {
  user_id: number; athlete_id: number; athlete_name: string | null; access_token: string; refresh_token: string;
  expires_at: number; scope: string | null; pull: number; last_sync: string | null; created_at: string;
};

export const getLink = (userId: number) =>
  db.prepare("SELECT * FROM strava_links WHERE user_id = ?").get(userId) as LinkRow | undefined;

export function authUrl(origin: string, state: string) {
  const c = need();
  const u = new URL("https://www.strava.com/oauth/authorize");
  u.search = new URLSearchParams({
    client_id: c.clientId, response_type: "code", redirect_uri: `${origin}/api/strava/callback`,
    approval_prompt: "auto", scope: SCOPE, state,
  }).toString();
  return u.toString();
}

async function tokenCall(params: Record<string, string>) {
  const c = need();
  const res = await fetch("https://www.strava.com/oauth/token", {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ client_id: c.clientId, client_secret: c.clientSecret, ...params }),
  });
  const j = await res.json().catch(() => ({}));
  if (!res.ok) throw new HttpError(502, `Strava said no (${j.message ?? res.status}). Check the Client ID and Secret on the Admin page.`);
  return j as { access_token: string; refresh_token: string; expires_at: number; athlete?: { id: number; firstname?: string; lastname?: string } };
}

/** Finishes the OAuth dance: saves the tokens against this user. */
export async function linkAccount(userId: number, code: string, scope: string) {
  if (!scope.includes("activity:read")) throw bad("Strava needs permission to see your activities. Connect again and leave the boxes ticked.");
  const t = await tokenCall({ code, grant_type: "authorization_code" });
  if (!t.athlete) throw new HttpError(502, "Strava didn't say who you are. Try again.");
  const other = db.prepare("SELECT user_id FROM strava_links WHERE athlete_id = ? AND user_id != ?").get(t.athlete.id, userId);
  if (other) throw bad("That Strava account is already linked to another AstroFit user.");
  const name = [t.athlete.firstname, t.athlete.lastname].filter(Boolean).join(" ") || null;
  db.prepare(`INSERT INTO strava_links (user_id, athlete_id, athlete_name, access_token, refresh_token, expires_at, scope)
    VALUES (?, ?, ?, ?, ?, ?, ?) ON CONFLICT(user_id) DO UPDATE SET athlete_id = excluded.athlete_id, athlete_name = excluded.athlete_name,
    access_token = excluded.access_token, refresh_token = excluded.refresh_token, expires_at = excluded.expires_at, scope = excluded.scope`)
    .run(userId, t.athlete.id, name, t.access_token, t.refresh_token, t.expires_at, scope);
}

async function accessToken(userId: number, force = false): Promise<string> {
  const l = getLink(userId);
  if (!l) throw bad("Strava isn't connected. Connect it in Settings.");
  if (!force && l.expires_at - 60 > Date.now() / 1000) return l.access_token;
  const t = await tokenCall({ grant_type: "refresh_token", refresh_token: l.refresh_token });
  db.prepare("UPDATE strava_links SET access_token = ?, refresh_token = ?, expires_at = ? WHERE user_id = ?")
    .run(t.access_token, t.refresh_token, t.expires_at, userId);
  return t.access_token;
}

async function stravaFetch<T = any>(userId: number, path: string, init: RequestInit = {}): Promise<T> {
  for (let attempt = 0; ; attempt++) {
    const token = await accessToken(userId, attempt > 0);
    const res = await fetch(path.startsWith("http") ? path : API + path, {
      ...init, headers: { ...(init.headers ?? {}), authorization: `Bearer ${token}` },
    });
    if (res.status === 401 && attempt === 0) continue;
    if (res.status === 429) throw new HttpError(429, "Strava's rate limit was hit. Try again in 15 minutes.");
    const j = await res.json().catch(() => null);
    if (!res.ok) {
      const detail = j?.errors?.map((e: { field?: string; code?: string }) => `${e.field ?? ""} ${e.code ?? ""}`.trim()).join(", ");
      throw new HttpError(res.status === 401 || res.status === 403 ? 400 : 502,
        res.status === 401 || res.status === 403
          ? "Strava turned down the request. Disconnect and connect again so it can ask for the right permissions."
          : `Strava error: ${j?.message ?? res.status}${detail ? ` (${detail})` : ""}`);
    }
    return j as T;
  }
}

export async function unlink(userId: number) {
  try { await stravaFetch(userId, "https://www.strava.com/oauth/deauthorize", { method: "POST" }); } catch { /* already gone */ }
  db.prepare("DELETE FROM strava_links WHERE user_id = ?").run(userId);
}

// ── Pull: Strava → AstroFit ──────────────────────────────────────────────────

type StravaActivity = {
  id: number; name: string; sport_type: string; type?: string; start_date: string; elapsed_time: number; moving_time: number;
  distance: number; total_elevation_gain?: number; average_heartrate?: number; calories?: number; kilojoules?: number;
  external_id?: string | null; trainer?: boolean; description?: string | null; manual?: boolean;
};

const IN_MAP: Record<string, string> = {
  Run: "Running", TrailRun: "Running", VirtualRun: "Treadmill", Walk: "Walking", Hike: "Hiking",
  Ride: "Cycling", MountainBikeRide: "Cycling", GravelRide: "Cycling", EBikeRide: "Cycling", EMountainBikeRide: "Cycling", Velomobile: "Cycling",
  VirtualRide: "Stationary Bike", Rowing: "Rowing", VirtualRow: "Rowing", Swim: "Swimming",
  Elliptical: "Elliptical", StairStepper: "Stair Climber", HighIntensityIntervalTraining: "HIIT",
};
/** Lifting stays in AstroFit, and these are almost always our own workouts coming back. */
const SKIP_SPORTS = new Set(["WeightTraining"]);

function activityTypeFor(userId: number, a: StravaActivity): number {
  const sport = a.sport_type || a.type || "Workout";
  const name = IN_MAP[sport] ?? (a.trainer && (sport === "Run") ? "Treadmill" : sport.replace(/([a-z])([A-Z])/g, "$1 $2"));
  const found = db.prepare("SELECT id FROM activity_types WHERE name = ? COLLATE NOCASE AND (is_builtin = 1 OR created_by = ?) ORDER BY is_builtin DESC LIMIT 1")
    .get(name, userId) as { id: number } | undefined;
  if (found) return found.id;
  return Number(db.prepare("INSERT INTO activity_types (name, has_distance, icon, is_builtin, created_by) VALUES (?, ?, 'other', 0, ?)")
    .run(name, a.distance > 0 ? 1 : 0, userId).lastInsertRowid);
}

async function routeFor(userId: number, a: StravaActivity): Promise<RoutePoint[] | null> {
  if (a.manual || !a.distance) return null;
  try {
    const s = await stravaFetch<{ latlng?: { data: [number, number][] }; time?: { data: number[] } }>(
      userId, `/activities/${a.id}/streams?keys=latlng,time&key_by_type=true`);
    const ll = s.latlng?.data, t = s.time?.data;
    if (!ll?.length || !t?.length) return null;
    const start = Date.parse(a.start_date);
    const out: RoutePoint[] = [];
    let lastT = -Infinity;
    for (let i = 0; i < ll.length; i++) {
      // About one point every 5 s is plenty for the map and splits, and keeps the row small.
      if (t[i] - lastT < 5 && i !== ll.length - 1) continue;
      out.push([Math.round(ll[i][0] * 1e6) / 1e6, Math.round(ll[i][1] * 1e6) / 1e6, start + t[i] * 1000]);
      lastT = t[i];
    }
    return out.length > 1 ? out : null;
  } catch { return null; }
}

/** Imports one activity. Returns false when skipped (lifting, our own upload, or already here). */
export async function importActivity(userId: number, a: StravaActivity): Promise<boolean> {
  if (SKIP_SPORTS.has(a.sport_type)) return false;
  if (a.external_id?.startsWith("astrofit-")) return false;
  if (db.prepare("SELECT 1 FROM strava_uploads u JOIN sessions s ON s.id = u.session_id WHERE s.user_id = ? AND u.strava_id = ?").get(userId, a.id)) return false;
  if (db.prepare("SELECT 1 FROM sessions WHERE user_id = ? AND source = 'strava' AND source_key = ?").get(userId, String(a.id))) return false;

  const route = await routeFor(userId, a);
  const started = new Date(a.start_date).toISOString();
  const ended = new Date(Date.parse(a.start_date) + a.elapsed_time * 1000).toISOString();
  const calories = a.calories ?? (a.kilojoules ? Math.round(a.kilojoules / 4.184 / 0.24) : null); // rides report work, not calories
  return db.transaction(() => {
    if (db.prepare("SELECT 1 FROM sessions WHERE user_id = ? AND source = 'strava' AND source_key = ?").get(userId, String(a.id))) return false;
    const typeId = activityTypeFor(userId, a);
    const sid = Number(db.prepare(`INSERT INTO sessions (user_id, name, started_at, ended_at, paused_s, notes, source, source_key)
      VALUES (?, ?, ?, ?, ?, ?, 'strava', ?)`).run(userId, (a.name || "Strava activity").slice(0, 100), started, ended,
      Math.max(0, a.elapsed_time - a.moving_time), a.description?.slice(0, 2000) || null, String(a.id)).lastInsertRowid);
    const bid = Number(db.prepare("INSERT INTO blocks (session_id, kind, position, activity_type_id) VALUES (?, 'cardio', 0, ?)").run(sid, typeId).lastInsertRowid);
    db.prepare(`INSERT INTO cardio (block_id, duration_s, distance_m, elevation_m, avg_hr, calories, route, done) VALUES (?, ?, ?, ?, ?, ?, ?, 1)`)
      .run(bid, a.moving_time || a.elapsed_time, a.distance || null, a.total_elevation_gain || null,
        a.average_heartrate ? Math.round(a.average_heartrate) : null, calories, route ? JSON.stringify(route) : null);
    return true;
  })();
}

export async function importById(userId: number, activityId: number) {
  const a = await stravaFetch<StravaActivity>(userId, `/activities/${activityId}`);
  return importActivity(userId, a);
}

const syncing = new Set<number>();

/** Pulls in anything new since the last sync (first time: the last 30 days). */
export async function syncRecent(userId: number): Promise<{ imported: number }> {
  const l = getLink(userId);
  if (!l || !l.pull) return { imported: 0 };
  if (syncing.has(userId)) return { imported: 0 };
  syncing.add(userId);
  try {
    const startedSync = nowIso();
    // Overlap by a day so an activity uploaded late (watch synced the next morning) isn't missed.
    const after = Math.floor((l.last_sync ? Date.parse(l.last_sync) - 86400_000 : Date.now() - 30 * 86400_000) / 1000);
    let imported = 0;
    for (let page = 1; page <= 4; page++) {
      const list = await stravaFetch<StravaActivity[]>(userId, `/athlete/activities?after=${after}&per_page=50&page=${page}`);
      for (const a of list) if (await importActivity(userId, a)) imported++;
      if (list.length < 50) break;
    }
    db.prepare("UPDATE strava_links SET last_sync = ? WHERE user_id = ?").run(startedSync, userId);
    return { imported };
  } finally { syncing.delete(userId); }
}

/** Called on Today: a catch-up sync at most every 15 minutes, in the background. */
export function maybeSync(userId: number) {
  const l = getLink(userId);
  if (!l || !l.pull || !stravaConfig()) return;
  if (l.last_sync && Date.now() - Date.parse(l.last_sync) < 15 * 60_000) return;
  void syncRecent(userId).catch(e => console.error("[strava] sync", (e as Error).message));
}

// ── Webhook ──────────────────────────────────────────────────────────────────

export async function subscribeWebhook(origin: string) {
  const c = need();
  if (!origin.startsWith("https://")) throw bad("Instant sync needs AstroFit on a public https address. Open the Admin page from that address and try again.");
  const verify = crypto.randomBytes(16).toString("hex");
  setSetting("strava_verify_token", verify);
  const auth = new URLSearchParams({ client_id: c.clientId, client_secret: c.clientSecret });
  // Strava allows one subscription per app; replace any old one (it may point at an old address).
  const existing = await fetch(`${API}/push_subscriptions?${auth}`).then(r => r.json()).catch(() => []) as { id: number }[];
  for (const s of Array.isArray(existing) ? existing : []) await fetch(`${API}/push_subscriptions/${s.id}?${auth}`, { method: "DELETE" }).catch(() => {});
  const res = await fetch(`${API}/push_subscriptions`, {
    method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ client_id: c.clientId, client_secret: c.clientSecret, callback_url: `${origin}/api/strava/webhook`, verify_token: verify }),
  });
  const j = await res.json().catch(() => ({}));
  if (!res.ok || !j.id) {
    const why = j?.errors?.map((e: { resource?: string; field?: string; code?: string }) => [e.field, e.code].filter(Boolean).join(" ")).join(", ");
    throw bad(`Strava couldn't reach ${origin}/api/strava/webhook${why ? ` (${why})` : ""}. It has to be reachable from the internet.`);
  }
  setSetting("strava_subscription_id", String(j.id));
  return "Instant sync is on. New Strava activities will show up within a minute or so.";
}

export const verifyToken = () => getSetting("strava_verify_token");

export async function handleWebhookEvent(e: { object_type?: string; aspect_type?: string; object_id?: number; owner_id?: number; subscription_id?: number; updates?: Record<string, string> }) {
  const sub = getSetting("strava_subscription_id");
  if (!sub || String(e.subscription_id) !== sub) return;
  const link = db.prepare("SELECT user_id, pull FROM strava_links WHERE athlete_id = ?").get(e.owner_id) as { user_id: number; pull: number } | undefined;
  if (!link) return;
  if (e.object_type === "athlete" && e.updates?.authorized === "false") {
    db.prepare("DELETE FROM strava_links WHERE user_id = ?").run(link.user_id);
    return;
  }
  if (e.object_type !== "activity" || !e.object_id || !link.pull) return;
  if (e.aspect_type === "create") await importById(link.user_id, e.object_id);
  else if (e.aspect_type === "update" && e.updates?.title) {
    db.prepare("UPDATE sessions SET name = ? WHERE user_id = ? AND source = 'strava' AND source_key = ?")
      .run(e.updates.title.slice(0, 100), link.user_id, String(e.object_id));
  }
}

// ── Push: AstroFit → Strava (only when asked) ────────────────────────────────

type UploadRow = { session_id: number; upload_id: number | null; strava_id: number | null; status: string; error: string | null; updated_at: string };

export function uploadStatus(userId: number, sessionId: number) {
  ownSession(userId, sessionId);
  const u = db.prepare("SELECT * FROM strava_uploads WHERE session_id = ?").get(sessionId) as UploadRow | undefined;
  return u ? { status: u.status, stravaId: u.strava_id, error: u.error } : null;
}

const OUT_BY_NAME: Record<string, string> = {
  Running: "Run", Treadmill: "Run", Walking: "Walk", Hiking: "Hike", Cycling: "Ride", "Stationary Bike": "Ride", "Assault Bike": "Ride",
  Rowing: "Rowing", Swimming: "Swim", Elliptical: "Elliptical", "Stair Climber": "StairStepper", HIIT: "HighIntensityIntervalTraining",
};
const INDOOR = new Set(["Treadmill", "Stationary Bike", "Assault Bike"]);
const OUT_BY_ICON: Record<string, string> = { run: "Run", walk: "Walk", bike: "Ride", row: "Rowing", swim: "Swim" };

function describe(user: UserRow, s: ReturnType<typeof getSession>): string {
  const lines: string[] = [];
  for (const b of s.blocks) {
    if (b.kind === "lift") {
      const sets = b.sets.filter(x => x.done && x.kind !== "warmup").map(x =>
        x.durationS != null && x.reps == null ? fmtDuration(x.durationS)
          : x.weightKg ? `${fmtWeight(x.weightKg, user.weight_unit)}×${x.reps ?? 0}` : `${x.reps ?? 0} reps`);
      if (sets.length) lines.push(`${b.exercise.displayName}: ${sets.join(", ")}`);
    } else if (b.cardio.done) {
      const bits = [b.cardio.durationS ? fmtDuration(b.cardio.durationS) : null,
        b.cardio.distanceM ? `${fmtDistance(b.cardio.distanceM, user.distance_unit)} ${user.distance_unit}` : null].filter(Boolean);
      lines.push(`${b.activity.name}${bits.length ? `: ${bits.join(", ")}` : ""}`);
    }
  }
  if (s.blocks.some(b => b.kind === "lift")) lines.push(`(weights in ${user.weight_unit})`);
  if (s.notes) lines.push("", s.notes);
  lines.push("", "Logged with AstroFit");
  return lines.join("\n");
}

function gpx(name: string, route: RoutePoint[]) {
  const esc = (t: string) => t.replace(/[<>&"]/g, c => ({ "<": "&lt;", ">": "&gt;", "&": "&amp;", '"': "&quot;" }[c]!));
  const pts = route.map(([lat, lon, t]) => `<trkpt lat="${lat}" lon="${lon}"><time>${new Date(t).toISOString()}</time></trkpt>`).join("");
  return `<?xml version="1.0" encoding="UTF-8"?><gpx version="1.1" creator="AstroFit" xmlns="http://www.topografix.com/GPX/1/1"><trk><name>${esc(name)}</name><trkseg>${pts}</trkseg></trk></gpx>`;
}

function record(sessionId: number, p: { uploadId?: number | null; stravaId?: number | null; status: string; error?: string | null }) {
  db.prepare(`INSERT INTO strava_uploads (session_id, upload_id, strava_id, status, error, updated_at) VALUES (?, ?, ?, ?, ?, ?)
    ON CONFLICT(session_id) DO UPDATE SET upload_id = excluded.upload_id, strava_id = excluded.strava_id, status = excluded.status,
    error = excluded.error, updated_at = excluded.updated_at`)
    .run(sessionId, p.uploadId ?? null, p.stravaId ?? null, p.status, p.error ?? null, nowIso());
}

/**
 * Sends one finished workout to Strava. `startLocal` is the start time as the person's clock showed it
 * ("2026-12-05T18:30:00"), which Strava wants for manual entries.
 */
export async function pushSession(user: UserRow, sessionId: number, startLocal: string) {
  const link = getLink(user.id);
  if (!link) throw bad("Connect Strava in Settings first.");
  if (!link.scope?.includes("activity:write")) throw bad("Strava didn't give permission to add activities. Disconnect and connect again, leaving every box ticked.");
  const row = ownSession(user.id, sessionId);
  if (!row.ended_at) throw bad("Finish the workout first.");
  if (row.source === "strava") throw bad("This one came from Strava, so it's already there.");
  const prev = uploadStatus(user.id, sessionId);
  if (prev?.status === "done") throw bad("Already sent to Strava.");
  if (prev?.status === "pending") return pollUpload(user.id, sessionId);
  if (!/^\d{4}-\d\d-\d\dT\d\d:\d\d(:\d\d)?$/.test(startLocal)) throw bad("startLocal required");

  const s = getSession(user, sessionId);
  const cardio = s.blocks.filter(b => b.kind === "cardio");
  const hasLift = s.blocks.some(b => b.kind === "lift");
  const description = describe(user, s);
  const withRoute = cardio.filter(b => b.cardio.route && b.cardio.route.length > 1);

  const sportFor = (b: (typeof cardio)[number]) => OUT_BY_NAME[b.activity.name] ?? OUT_BY_ICON[b.activity.icon ?? ""] ?? "Workout";

  try {
    // A GPS route goes up as a GPX file so Strava draws the map and works out splits itself.
    if (withRoute.length === 1 && !(hasLift && cardio.length > 1)) {
      const b = withRoute[0];
      const form = new FormData();
      form.set("file", new Blob([gpx(s.name, b.cardio.route as RoutePoint[])], { type: "application/gpx+xml" }), `astrofit-${sessionId}.gpx`);
      form.set("data_type", "gpx");
      form.set("name", s.name);
      form.set("description", description);
      form.set("sport_type", sportFor(b));
      form.set("external_id", `astrofit-${sessionId}`);
      const up = await stravaFetch<{ id: number; error: string | null; activity_id: number | null }>(user.id, "/uploads", { method: "POST", body: form });
      record(sessionId, { uploadId: up.id, status: "pending" });
      return pollUpload(user.id, sessionId);
    }

    const single = cardio.length === 1 && !hasLift ? cardio[0] : null;
    const sport = hasLift ? "WeightTraining" : single ? sportFor(single) : "Workout";
    const distance = cardio.reduce((a, b) => a + (b.cardio.distanceM ?? 0), 0);
    const body = new URLSearchParams({
      name: s.name, sport_type: sport, start_date_local: startLocal,
      elapsed_time: String(Math.max(60, Math.round(durationOf(row)))), description,
    });
    if (distance) body.set("distance", String(Math.round(distance)));
    if (single && INDOOR.has(single.activity.name)) body.set("trainer", "1");
    const a = await stravaFetch<{ id: number }>(user.id, "/activities", {
      method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" }, body,
    });
    record(sessionId, { stravaId: a.id, status: "done" });
    return { status: "done", stravaId: a.id, error: null };
  } catch (e) {
    record(sessionId, { status: "error", error: (e as Error).message });
    throw e;
  }
}

/** GPX uploads take Strava a few seconds to process. Wait a little, then report where it got to. */
async function pollUpload(userId: number, sessionId: number) {
  const u = db.prepare("SELECT upload_id FROM strava_uploads WHERE session_id = ?").get(sessionId) as { upload_id: number | null };
  for (let i = 0; i < 6 && u?.upload_id; i++) {
    await new Promise(r => setTimeout(r, 1500));
    const up = await stravaFetch<{ status: string; error: string | null; activity_id: number | null }>(userId, `/uploads/${u.upload_id}`);
    if (up.activity_id) { record(sessionId, { uploadId: u.upload_id, stravaId: up.activity_id, status: "done" }); return { status: "done", stravaId: up.activity_id, error: null }; }
    if (up.error) {
      const dup = /duplicate of .*?(\d{5,})/i.exec(up.error);
      if (dup) { record(sessionId, { uploadId: u.upload_id, stravaId: Number(dup[1]), status: "done" }); return { status: "done", stravaId: Number(dup[1]), error: null }; }
      record(sessionId, { uploadId: u.upload_id, status: "error", error: up.error });
      throw bad(`Strava couldn't take it: ${up.error}`);
    }
  }
  return { status: "pending", stravaId: null, error: null };
}
