// Balance check: which body parts you've been skipping, and what to do about it.
// Looks at the last four weeks of lifting, averages working sets per muscle per week, and flags
// any muscle under LOW. Also catches two lopsided habits: pressing far more than pulling, and
// quads far outweighing hamstrings. Each flag comes with exercises (leaning toward ones you
// already do) and a short ready-to-start session.
import { db } from "./db";
import { listExercises } from "./repo/exercises";
import { MUSCLES, type Muscle } from "./exerciseSeed";
import { exerciseCue } from "./exerciseCues";
import type { BalanceCheck, BalanceExercise, BalanceRec, ExerciseDTO, RoutineBlockDTO } from "./types";

const DAY = 86_400_000;
const WINDOW_DAYS = 28;
/** Weekly sets under this for a muscle isn't enough to keep it, let alone build it. */
export const LOW = 4;
/** A solid week for one muscle. */
export const TARGET = 10;
/** Fewer lifting sessions than this in the window and there's too little to judge. */
const MIN_SESSIONS = 3;

const WORKING = `st.done = 1 AND st.kind IN ('normal','failure')`;

export const BODY_PARTS: { id: string; label: string; muscles: Muscle[]; why: string }[] = [
  { id: "shoulders", label: "Shoulders", muscles: ["front_delts", "side_delts", "rear_delts"],
    why: "Side delts give your shoulders their width, and rear delts keep the joint healthy under all that pressing. Presses mostly hit the front, so the other two need their own work." },
  { id: "chest", label: "Chest", muscles: ["chest"],
    why: "Your chest drives every press and push. Without it, bench and overhead numbers stall." },
  { id: "back", label: "Back", muscles: ["lats", "upper_back"],
    why: "A strong back balances all the pressing, keeps your shoulders healthy and your posture upright." },
  { id: "arms", label: "Arms", muscles: ["biceps", "triceps"],
    why: "Rows and presses work your arms a bit, but they grow best with some direct work too." },
  { id: "legs", label: "Legs", muscles: ["quads", "hamstrings", "glutes", "calves"],
    why: "Legs are half your muscle. Training them helps everything from your deadlift to your running." },
  { id: "core", label: "Core", muscles: ["abs", "obliques"],
    why: "A strong core is what lets you brace under heavy squats and deadlifts." },
];

const label = (m: string) => MUSCLES.find(x => x.id === m)?.label ?? m;
const round = (n: number) => Math.round(n * 2) / 2;

export function balanceCheck(userId: number, now = Date.now()): BalanceCheck {
  const from = new Date(now - WINDOW_DAYS * DAY).toISOString();
  const sessions = db.prepare(`SELECT MIN(se.started_at) first, COUNT(DISTINCT se.id) n
    FROM sessions se JOIN blocks b ON b.session_id = se.id JOIN sets st ON st.block_id = b.id
    WHERE se.user_id = ? AND se.started_at >= ? AND b.kind = 'lift' AND ${WORKING}`).get(userId, from) as { first: string | null; n: number };

  if (sessions.n < MIN_SESSIONS) return { enough: false, sessions: sessions.n, parts: [], recs: [] };

  // Someone who started logging two weeks ago shouldn't have their week averaged over four.
  const weeks = Math.min(WINDOW_DAYS / 7, Math.max(1, (now - Date.parse(sessions.first!)) / (7 * DAY)));

  const rows = db.prepare(`SELECT e.primary_muscles p, e.secondary_muscles s, COUNT(st.id) n, MAX(se.started_at) last
    FROM sets st JOIN blocks b ON b.id = st.block_id JOIN sessions se ON se.id = b.session_id JOIN exercises e ON e.id = b.exercise_id
    WHERE se.user_id = ? AND se.started_at >= ? AND ${WORKING}
    GROUP BY e.id`).all(userId, from) as { p: string; s: string; n: number; last: string }[];

  const total: Record<string, number> = {};
  for (const r of rows) {
    for (const m of JSON.parse(r.p)) total[m] = (total[m] ?? 0) + r.n;
    for (const m of JSON.parse(r.s)) total[m] = (total[m] ?? 0) + r.n * 0.5;
  }
  const weekly = (m: string) => (total[m] ?? 0) / weeks;

  // Last time each muscle was the main target, looking back further than the window.
  const lastRows = db.prepare(`SELECT e.primary_muscles p, MAX(se.started_at) last
    FROM sets st JOIN blocks b ON b.id = st.block_id JOIN sessions se ON se.id = b.session_id JOIN exercises e ON e.id = b.exercise_id
    WHERE se.user_id = ? AND ${WORKING} GROUP BY e.id`).all(userId) as { p: string; last: string }[];
  const lastHit: Record<string, string> = {};
  for (const r of lastRows) for (const m of JSON.parse(r.p)) if (!lastHit[m] || r.last > lastHit[m]) lastHit[m] = r.last;
  const daysSince = (m: string) => lastHit[m] ? Math.floor((now - Date.parse(lastHit[m])) / DAY) : null;

  const parts = BODY_PARTS.map(p => ({
    id: p.id, label: p.label,
    weekly: round(p.muscles.reduce((a, m) => a + weekly(m), 0) / p.muscles.length),
    muscles: p.muscles.map(m => ({ id: m, label: label(m), weekly: round(weekly(m)) })),
  }));

  // ── Recommendations ──
  type Draft = { part: (typeof BODY_PARTS)[number]; targets: Muscle[]; score: number; lines: string[] };
  const drafts = new Map<string, Draft>();
  const draftFor = (partId: string) => {
    const part = BODY_PARTS.find(p => p.id === partId)!;
    if (!drafts.has(partId)) drafts.set(partId, { part, targets: [], score: 0, lines: [] });
    return drafts.get(partId)!;
  };

  for (const part of BODY_PARTS) {
    const low = part.muscles.filter(m => weekly(m) < LOW);
    if (!low.length) continue;
    const d = draftFor(part.id);
    for (const m of low) {
      d.targets.push(m);
      d.score += (LOW - weekly(m)) / LOW;
      const since = daysSince(m);
      d.lines.push(`${label(m)}: ${round(weekly(m))} sets a week` +
        (since === null ? ", no direct work logged" : since > 7 ? `, last trained ${since} days ago` : ""));
    }
    // A whole body part missing matters more than one small muscle in it.
    d.score *= 1 + low.length / part.muscles.length;
  }

  const push = weekly("chest") + weekly("front_delts");
  const pull = weekly("lats") + weekly("upper_back");
  if (push >= 6 && push > pull * 1.5) {
    const d = draftFor("back");
    for (const m of ["lats", "upper_back"] as Muscle[]) if (!d.targets.includes(m)) d.targets.push(m);
    if (weekly("rear_delts") < LOW && !d.targets.includes("rear_delts")) d.targets.push("rear_delts");
    d.score += push / Math.max(pull, 1) / 2;
    d.lines.push(pull < 1
      ? "You're pressing but barely pulling. Rows and pulldowns balance it out and protect your shoulders."
      : `About ${round(push / pull)} pressing sets for every pulling set. Closer to 1:1 is easier on your shoulders and posture.`);
  }

  const quads = weekly("quads"), hams = weekly("hamstrings");
  if (quads >= 6 && quads > hams * 2) {
    const d = draftFor("legs");
    if (!d.targets.includes("hamstrings")) d.targets.push("hamstrings");
    d.score += quads / Math.max(hams, 1) / 3;
    d.lines.push(`Your quads get about ${round(quads / Math.max(hams, 0.5))}× the work of your hamstrings. Balanced legs are kinder to your knees.`);
  }

  const pool = exercisePool(userId);
  const recs: BalanceRec[] = [...drafts.values()]
    .sort((a, b) => b.score - a.score)
    .slice(0, 3)
    .map(d => {
      const exercises = pickExercises(pool, d.targets);
      return {
        part: d.part.id,
        label: d.part.label,
        severity: d.targets.some(m => weekly(m) < 1) ? "missing" : "low",
        title: `Hit your ${d.part.label.toLowerCase()}`,
        lines: d.lines,
        why: d.part.why,
        targets: d.targets.map(m => ({ id: m, label: label(m), weekly: round(weekly(m)) })),
        exercises,
        quick: { name: `${d.part.label} top-up`, blocks: quickSession(exercises, d.targets) },
      };
    });

  return { enough: true, sessions: sessions.n, parts, recs };
}

type PoolItem = ExerciseDTO & { timesDone: number; rank: number };

function exercisePool(userId: number): PoolItem[] {
  const usage = new Map((db.prepare(`SELECT b.exercise_id id, COUNT(DISTINCT b.session_id) n FROM blocks b JOIN sessions s ON s.id = b.session_id
    WHERE s.user_id = ? AND s.ended_at IS NOT NULL AND b.exercise_id IS NOT NULL GROUP BY b.exercise_id`).all(userId) as { id: number; n: number }[]).map(r => [r.id, r.n]));
  const ranks = new Map((db.prepare("SELECT id, rank FROM exercises").all() as { id: number; rank: number | null }[]).map(r => [r.id, r.rank ?? 5]));
  return listExercises(userId)
    .filter(e => (e.isBuiltin || usage.has(e.id)) && e.pattern !== "conditioning" && e.pattern !== "power")
    .map(e => ({ ...e, timesDone: usage.get(e.id) ?? 0, rank: ranks.get(e.id) ?? 5 }));
}

/** Easier to get to, so they win a tie. */
const HANDY: Record<string, number> = { dumbbell: 0.2, bodyweight: 0.15, cable: 0.1, band: 0.05 };

/**
 * Up to three per muscle, best first; lower rank is more standard, and ones you already do get a boost.
 * Oddball picks (rank 7+, like upright rows) only show up if you already do them.
 */
function pickExercises(pool: PoolItem[], targets: Muscle[]): BalanceExercise[] {
  const score = (e: PoolItem) => e.rank - Math.min(e.timesDone, 6) * 0.4 - (HANDY[e.equipment] ?? 0);
  pool = pool.filter(e => e.rank < 7 || e.timesDone > 0);
  const out: BalanceExercise[] = [];
  const seen = new Set<string>();
  for (const m of targets) {
    const picks = pool.filter(e => e.primary.includes(m)).sort((a, b) => score(a) - score(b) || a.displayName.localeCompare(b.displayName));
    let n = 0;
    for (const e of picks) {
      // One version of each movement per muscle, so you see a dumbbell lateral raise, not three lateral raises.
      if (seen.has(`${m}:${e.name}`)) continue;
      seen.add(`${m}:${e.name}`);
      const existing = out.find(x => x.id === e.id);
      if (existing) { if (!existing.for.includes(m)) existing.for.push(m); continue; }
      out.push({ id: e.id, displayName: e.displayName, equipment: e.equipment, pattern: e.pattern, logType: e.logType,
        timesDone: e.timesDone, cue: exerciseCue(e.name), for: [m] });
      if (++n >= 3) break;
    }
  }
  return out;
}

/** A short session: the top pick for each target muscle, filled out to four exercises, three sets each. */
function quickSession(exercises: BalanceExercise[], targets: Muscle[]): RoutineBlockDTO[] {
  const chosen: BalanceExercise[] = [];
  for (const m of targets) {
    const e = exercises.find(x => x.for.includes(m) && !chosen.includes(x));
    if (e && chosen.length < 4) chosen.push(e);
  }
  for (const e of exercises) if (chosen.length < 4 && !chosen.includes(e)) chosen.push(e);
  const compound = new Set(["squat", "hinge", "lunge", "h_push", "v_push", "h_pull", "v_pull"]);
  return chosen.map(e => {
    const big = compound.has(e.pattern ?? "");
    const timed = e.logType === "time";
    return {
      kind: "lift", superset: null, exerciseId: e.id, activityTypeId: null,
      setsCount: 3, repMin: timed ? null : big ? 8 : 10, repMax: timed ? null : big ? 12 : 15,
      targetWeightKg: null, restS: big ? 120 : 75, targetDurationS: null, targetDistanceM: null, notes: e.cue,
    };
  });
}
