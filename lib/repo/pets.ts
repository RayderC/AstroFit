import { randomInt } from "crypto";
import { db, nowIso } from "../db";
import { bad, notFound, type UserRow } from "../api";
import { getSetting } from "../settings";
import { localDay, safeTz } from "../tz";
import {
  BOOST_COST, formPath, hatchable, nextForms, NICKNAME_MAX, odds, pickPet, RARITIES, SHINY_CHANCE, type Effort, type Evolved, type Look, type OpenedEgg, type PetDTO, type PetResult, type PetsDTO, type PetSpecies,
} from "../pets";
import { library, petById } from "../petFile";
import { recordsIn } from "./sessions";

const MIN_SETS = 4, MIN_CARDIO_S = 600;
const DAY_MS = 86400_000;
const random = () => randomInt(2 ** 40) / 2 ** 40;

export const petsAllowed = () => getSetting("pets_off") !== "1";
const petsOn = (user: UserRow) => petsAllowed() && !!user.pets_on;

// ── How hard a workout was ──

const median = (a: number[]) => { const s = [...a].sort((x, y) => x - y); const m = s.length >> 1; return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; };

type Lift = { id: number; sets: number; volume: number; muscles: Map<string, number> };
/** Sets, volume and sets per main muscle of finished workouts. Warm-ups don't count. */
function lifts(userId: number, where: string, ...args: unknown[]): Lift[] {
  const rows = db.prepare(`SELECT se.id, e.primary_muscles pm, COUNT(*) n, COALESCE(SUM(st.weight_kg * st.reps), 0) vol
    FROM sessions se JOIN blocks b ON b.session_id = se.id JOIN exercises e ON e.id = b.exercise_id JOIN sets st ON st.block_id = b.id
    WHERE se.user_id = ? AND se.ended_at IS NOT NULL AND st.done = 1 AND st.kind != 'warmup' AND ${where}
    GROUP BY se.id, b.id ORDER BY se.started_at DESC`).all(userId, ...args) as { id: number; pm: string; n: number; vol: number }[];
  const out = new Map<number, Lift>();
  for (const r of rows) {
    const l = out.get(r.id) ?? { id: r.id, sets: 0, volume: 0, muscles: new Map() };
    l.sets += r.n; l.volume += r.vol;
    for (const m of JSON.parse(r.pm || "[]") as string[]) l.muscles.set(m, (l.muscles.get(m) ?? 0) + r.n);
    out.set(r.id, l);
  }
  return [...out.values()];
}

/** 0 to 1: how alike two workouts' muscles are, so leg day is only compared with leg days. */
function alike(a: Map<string, number>, b: Map<string, number>) {
  let dot = 0, na = 0, nb = 0;
  for (const [m, v] of a) { dot += v * (b.get(m) ?? 0); na += v * v; }
  for (const v of b.values()) nb += v * v;
  return na && nb ? dot / Math.sqrt(na * nb) : 0;
}

/** Null when it's too small to count as a workout. */
export function effort(userId: number, sessionId: number): Effort | null {
  const s = db.prepare("SELECT started_at FROM sessions WHERE id = ? AND user_id = ?").get(sessionId, userId) as { started_at: string } | undefined;
  if (!s) return null;
  const now = lifts(userId, "se.id = ?", sessionId)[0];
  const records = new Set(recordsIn(userId, sessionId).map(r => r.exercise)).size;
  if (now && now.sets >= MIN_SETS) {
    const since = new Date(Date.parse(s.started_at) - 180 * DAY_MS).toISOString();
    const before = lifts(userId, "se.started_at < ? AND se.started_at > ? AND se.id != ?", s.started_at, since, sessionId)
      .filter(l => l.sets >= MIN_SETS && alike(l.muscles, now.muscles) >= 0.6).slice(0, 6);
    // Two or more to compare with, or it's a normal day by definition.
    if (before.length < 2) return { kind: "lift", ratio: 1, records };
    const vol = median(before.map(l => l.volume));
    return { kind: "lift", ratio: vol > 0 ? now.volume / vol : now.sets / median(before.map(l => l.sets)), records };
  }

  type Cardio = { a: number; s: number | null; m: number | null };
  const mine = (db.prepare(`SELECT b.activity_type_id a, SUM(c.duration_s) s, SUM(c.distance_m) m FROM cardio c JOIN blocks b ON b.id = c.block_id
    WHERE b.session_id = ? AND c.done = 1 GROUP BY b.activity_type_id`).all(sessionId) as Cardio[]).sort((x, y) => (y.s ?? 0) - (x.s ?? 0));
  if (mine.reduce((t, c) => t + (c.s ?? 0), 0) < MIN_CARDIO_S) return null;
  const main = mine[0];
  const before = db.prepare(`SELECT SUM(c.duration_s) s, SUM(c.distance_m) m FROM cardio c JOIN blocks b ON b.id = c.block_id JOIN sessions se ON se.id = b.session_id
    WHERE se.user_id = ? AND b.activity_type_id = ? AND se.ended_at IS NOT NULL AND se.started_at < ? AND se.id != ? AND c.done = 1
    GROUP BY se.id ORDER BY se.started_at DESC LIMIT 6`).all(userId, main.a, s.started_at, sessionId) as Omit<Cardio, "a">[];
  const k = main.m && before.filter(c => c.m).length >= 2 ? "m" : "s";
  const usual = before.map(c => c[k] ?? 0).filter(v => v > 0);
  return { kind: "cardio", ratio: usual.length >= 2 ? (main[k] ?? 0) / median(usual) : 1, records };
}

// ── Eggs ──

type Roll = { id: number; chance: number; won: number; species: string | null; opened_at: string | null; evolved: string | null; evolved_level: number | null };

/**
 * One chance a day, for the first workout big enough to count. The day is the one it ended on where the person is.
 * Deleting the workout afterwards doesn't give the chance back.
 */
export function rollFor(user: UserRow, sessionId: number, tz: string | null | undefined, rng: () => number = random) {
  if (!petsOn(user)) return;
  const s = db.prepare("SELECT ended_at FROM sessions WHERE id = ? AND user_id = ?").get(sessionId, user.id) as { ended_at: string | null } | undefined;
  if (!s?.ended_at) return;
  const e = effort(user.id, sessionId);
  if (!e) return;
  db.transaction(() => {
    const day = localDay(s.ended_at!, safeTz(tz));
    if (db.prepare("SELECT 1 FROM pet_rolls WHERE user_id = ? AND (day = ? OR session_id = ?)").get(user.id, day, sessionId)) return;
    const boost = !!(db.prepare("SELECT pet_boost FROM users WHERE id = ?").get(user.id) as { pet_boost: number }).pet_boost;
    const { chance, luck } = odds(e, boost);
    const pool = hatchable(library());
    const won = pool.length > 0 && rng() < chance;
    const species = won ? pickPet(pool, luck, rng(), rng())!.id : null;
    const evolved = growBuddy(user.id);
    db.prepare("INSERT INTO pet_rolls (user_id, session_id, day, chance, won, species, evolved, evolved_level, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)")
      .run(user.id, sessionId, day, pool.length ? chance : 0, won ? 1 : 0, species, evolved?.id ?? null, evolved?.level ?? null, nowIso());
    if (boost && pool.length) db.prepare("UPDATE users SET pet_boost = 0 WHERE id = ?").run(user.id);
  })();
}

/** The day's workout counts toward the buddy's next form. Returns what it became, if it got there. With more than one to pick from, it waits for the "evolve" action. */
function growBuddy(userId: number): { id: string; level: number } | null {
  const r = db.prepare("SELECT p.* FROM users u JOIN pets p ON p.user_id = u.id AND p.species = u.pet_buddy WHERE u.id = ?").get(userId) as PetRow | undefined;
  const p = petById(r?.species);
  if (!r || !p) return null;
  const at = formAt(p, r.level), to = nextForms(p.forms, at), need = p.forms[at].workouts;
  if (!to.length) return null;
  const done = Math.min(need, r.buddy_workouts + 1), up = done >= need && to.length === 1;
  const level = (up ? to[0] : at) + 1;
  db.prepare("UPDATE pets SET level = ?, buddy_workouts = ? WHERE user_id = ? AND species = ?").run(level, up ? 0 : done, userId, p.id);
  return up ? { id: p.id, level } : null;
}

/** Never gets in the way of saving a workout. */
export function rollSafely(user: UserRow, sessionId: number, tz: string | null | undefined) {
  try { rollFor(user, sessionId, tz); } catch (e) { console.error("[pets]", e); }
}

/** Workouts that didn't come from the Finish button only count while they're new, so importing old runs gives nothing. */
export function rollIfRecent(user: UserRow, sessionId: number, tz: string | null | undefined) {
  const s = db.prepare("SELECT ended_at FROM sessions WHERE id = ? AND user_id = ?").get(sessionId, user.id) as { ended_at: string | null } | undefined;
  const age = Date.now() - Date.parse(s?.ended_at ?? "");
  if (age > -DAY_MS / 24 && age < DAY_MS) rollSafely(user, sessionId, tz);
}

/** For the finish screen. Null when pets are off. */
export function petResult(user: UserRow, sessionId: number): PetResult | null {
  if (!petsOn(user)) return null;
  const r = db.prepare("SELECT * FROM pet_rolls WHERE session_id = ? AND user_id = ?").get(sessionId, user.id) as Roll | undefined;
  if (r) {
    const p = petById(r.evolved), look = p && r.evolved_level ? p.forms[r.evolved_level - 1] : undefined;
    const before = look?.from != null ? p!.forms[look.from] : undefined;
    const row = p && db.prepare("SELECT * FROM pets WHERE user_id = ? AND species = ?").get(user.id, p.id) as PetRow | undefined;
    const buddy = petStatus(user)?.buddy;
    const evolved: { evolved?: Evolved; choose?: string } = buddy?.next?.choose ? { choose: buddy.nickname ?? buddy.look.name } : p && look && before && row
      ? { evolved: { from: row.nickname ?? before.name, rarity: p.rarity, look: lookOf(look), level: formPath(p.forms, r.evolved_level! - 1).length, shiny: !!row.owns_shiny && !!row.show_shiny } } : {};
    if (r.won) return { state: "egg", rollId: r.id, opened: !!r.opened_at, ...evolved };
    return r.chance ? { state: "none", chance: r.chance, ...evolved } : { state: "empty", ...evolved };
  }
  return { state: effort(user.id, sessionId) ? "used" : "small" };
}

/** Same answer however many times it's asked, in case the first one got lost. */
export function openEgg(userId: number, rollId: number, rng: () => number = random): OpenedEgg {
  return db.transaction(() => {
    const r = db.prepare("SELECT * FROM pet_rolls WHERE id = ? AND user_id = ? AND won = 1").get(rollId, userId) as (Roll & { points: number | null; shiny: number }) | undefined;
    if (!r) throw notFound("Egg not found");
    // The pet may have been deleted while the egg waited. Then something else is in there.
    const p = petById(r.species) ?? (r.opened_at ? null : pickPet(hatchable(library()), 0, rng(), rng()));
    if (!p) throw r.opened_at ? notFound("That pet isn't around any more") : bad("There are no pets to hatch yet. Your egg will wait");
    if (r.opened_at) return { ...hatched(p, !!r.shiny), duplicate: r.points != null, points: r.points ?? 0 };
    const isNew = addPet(userId, p.id, "workout"), shiny = rng() < SHINY_CHANCE;
    // A shiny one of a pet they already have gives theirs the colors too.
    if (shiny) makeShiny(userId, p.id);
    const points = isNew ? null : RARITIES[p.rarity].dup;
    if (points) db.prepare("UPDATE users SET pet_points = pet_points + ? WHERE id = ?").run(points, userId);
    db.prepare("UPDATE pet_rolls SET opened_at = ?, points = ?, species = ?, shiny = ? WHERE id = ?").run(nowIso(), points, p.id, shiny ? 1 : 0, rollId);
    return { ...hatched(p, shiny), duplicate: !isNew, points: points ?? 0 };
  })();
}

// ── The collection ──

type PetRow = { species: string; nickname: string | null; owns_shiny: number; show_shiny: number; got_at: string; level: number; buddy_workouts: number };

/** `level` in the database is the form's place counted from 1. */
const formAt = (p: PetSpecies, level: number) => Math.min(level, p.forms.length) - 1;
const lookOf = ({ name, blurb, art, shiny, motion }: Look): Look => ({ name, blurb, art, shiny, motion });
/** Eggs only ever give level 1. */
const hatched = (p: PetSpecies, shiny: boolean) => ({ species: p.id, rarity: p.rarity, look: lookOf(p.forms[0]), shiny });
const makeShiny = (userId: number, species: string) => { db.prepare("UPDATE pets SET owns_shiny = 1, show_shiny = 1 WHERE user_id = ? AND species = ?").run(userId, species); };

/** False if they already had one. The first pet becomes the buddy. */
function addPet(userId: number, species: string, source: string) {
  const isNew = db.prepare("INSERT INTO pets (user_id, species, source, got_at) VALUES (?, ?, ?, ?) ON CONFLICT DO NOTHING").run(userId, species, source, nowIso()).changes > 0;
  if (isNew && petsOf(userId).length === 1) db.prepare("UPDATE users SET pet_buddy = ? WHERE id = ?").run(species, userId);
  return isNew;
}

/** Null for a pet the admin deleted. Its row stays, so it's back if the pet is. */
function toPet(r: PetRow): PetDTO | null {
  const p = petById(r.species);
  if (!p) return null;
  const form = formAt(p, r.level), f = p.forms[form], to = nextForms(p.forms, form), done = Math.min(r.buddy_workouts, f.workouts);
  return {
    species: r.species, rarity: p.rarity, look: lookOf(f), nickname: r.nickname, shiny: !!r.owns_shiny && !!r.show_shiny, ownsShiny: !!r.owns_shiny, gotAt: r.got_at,
    form, level: formPath(p.forms, form).length, next: to.length ? { done, need: f.workouts, choose: to.length > 1 && done >= f.workouts ? to : null } : null,
  };
}
const petsOf = (userId: number) => (db.prepare("SELECT * FROM pets WHERE user_id = ? ORDER BY got_at, species").all(userId) as PetRow[]).map(toPet).filter(p => p !== null);

function own(userId: number, species: unknown) {
  const r = db.prepare("SELECT * FROM pets WHERE user_id = ? AND species = ?").get(userId, String(species)) as PetRow | undefined;
  const p = petById(String(species));
  if (!r || !p) throw notFound("You don't have that pet");
  return { row: r, pet: p };
}

function spend(userId: number, points: number) {
  const ok = db.prepare("UPDATE users SET pet_points = pet_points - ? WHERE id = ? AND pet_points >= ?").run(points, userId, points).changes;
  if (!ok) throw bad(`That costs ${points} points`);
}

export function getPets(user: UserRow): PetsDTO {
  const u = db.prepare("SELECT pet_points, pet_boost, pet_buddy FROM users WHERE id = ?").get(user.id) as { pet_points: number; pet_boost: number; pet_buddy: string | null };
  return {
    pets: petsOf(user.id), points: u.pet_points, boost: !!u.pet_boost, buddy: u.pet_buddy,
    eggs: db.prepare("SELECT id, day FROM pet_rolls WHERE user_id = ? AND won = 1 AND opened_at IS NULL ORDER BY day").all(user.id) as PetsDTO["eggs"],
    others: db.prepare(`SELECT u.id, u.username, COUNT(p.species) count FROM users u JOIN pets p ON p.user_id = u.id
      WHERE u.id != ? AND u.disabled = 0 AND u.pets_on = 1 GROUP BY u.id ORDER BY count DESC, u.username`).all(user.id) as PetsDTO["others"],
    library: library(),
  };
}

/** Someone else's collection, to look at. */
export function viewPets(userId: number) {
  const u = db.prepare("SELECT id, username FROM users WHERE id = ? AND disabled = 0 AND pets_on = 1").get(userId) as { id: number; username: string } | undefined;
  if (!u) throw notFound("They don't have pets");
  return { username: u.username, pets: petsOf(u.id) };
}

/** What the rest of the app shows: the chosen pet, and whether anything is waiting. */
export function petStatus(user: UserRow) {
  if (!petsOn(user)) return null;
  const r = user.pet_buddy ? db.prepare("SELECT * FROM pets WHERE user_id = ? AND species = ?").get(user.id, user.pet_buddy) as PetRow | undefined : undefined;
  const n = (sql: string) => (db.prepare(sql).get(user.id) as { c: number }).c;
  return {
    buddy: r ? toPet(r) : null,
    eggs: n("SELECT COUNT(*) c FROM pet_rolls WHERE user_id = ? AND won = 1 AND opened_at IS NULL"),
    count: petsOf(user.id).length,
    /** Nothing can hatch until the admin has made a pet. */
    ready: hatchable(library()).length > 0,
  };
}

export function petAction(user: UserRow, b: { action?: unknown; species?: unknown; rollId?: unknown; nickname?: unknown; on?: unknown; to?: unknown }, rng: () => number = random): OpenedEgg | void {
  if (!petsOn(user)) throw bad("Pets are turned off");
  return db.transaction((): OpenedEgg | void => {
    switch (b.action) {
      case "starter": {
        // The free first egg. Asking again gives the same answer, in case the first one got lost.
        const rows = db.prepare("SELECT species, source, owns_shiny FROM pets WHERE user_id = ?").all(user.id) as { species: string; source: string; owns_shiny: number }[];
        const mine = rows.filter(x => petById(x.species)), had = mine.find(x => x.source === "starter");
        if (had) return { ...hatched(petById(had.species)!, !!had.owns_shiny), duplicate: false, points: 0 };
        if (mine.length) throw bad("You already have your first pet");
        const p = pickPet(hatchable(library()), 0, rng(), rng());
        if (!p) throw bad("There are no pets to hatch yet");
        addPet(user.id, p.id, "starter");
        const shiny = rng() < SHINY_CHANCE;
        if (shiny) makeShiny(user.id, p.id);
        return { ...hatched(p, shiny), duplicate: false, points: 0 };
      }
      case "open": return openEgg(user.id, Number(b.rollId) || 0, rng);
      case "buy": {
        const p = hatchable(library()).find(x => x.id === b.species);
        if (!p) throw bad("You can't get that pet right now");
        if (!addPet(user.id, p.id, "points")) throw bad("You already have that pet");
        return spend(user.id, RARITIES[p.rarity].cost);
      }
      case "shiny": {
        const { row, pet } = own(user.id, b.species);
        if (row.owns_shiny) throw bad("You already have its shiny colors");
        spend(user.id, RARITIES[pet.rarity].shiny);
        makeShiny(user.id, pet.id);
        return;
      }
      case "showShiny": {
        const { pet } = own(user.id, b.species);
        db.prepare("UPDATE pets SET show_shiny = ? WHERE user_id = ? AND species = ?").run(b.on ? 1 : 0, user.id, pet.id);
        return;
      }
      case "boost": {
        if (!db.prepare("UPDATE users SET pet_boost = 1 WHERE id = ? AND pet_boost = 0").run(user.id).changes) throw bad("Your next workout already has better odds");
        return spend(user.id, BOOST_COST);
      }
      case "name": {
        const { pet } = own(user.id, b.species);
        const name = typeof b.nickname === "string" ? [...b.nickname.replace(/[\p{C}\s]+/gu, " ").trim()].slice(0, NICKNAME_MAX).join("") : "";
        db.prepare("UPDATE pets SET nickname = ? WHERE user_id = ? AND species = ?").run(name || null, user.id, pet.id);
        return;
      }
      case "evolve": {
        const { row, pet } = own(user.id, b.species);
        const to = toPet(row)?.next?.choose?.find(x => x === b.to);
        if (to == null) throw bad("It can't evolve into that right now");
        db.prepare("UPDATE pets SET level = ?, buddy_workouts = 0 WHERE user_id = ? AND species = ?").run(to + 1, user.id, pet.id);
        return;
      }
      case "buddy": {
        const id = b.species == null ? null : own(user.id, b.species).pet.id;
        db.prepare("UPDATE users SET pet_buddy = ? WHERE id = ?").run(id, user.id);
        return;
      }
      default: throw bad("Unknown action");
    }
  })();
}

export function exportPets(userId: number) {
  return {
    points: (db.prepare("SELECT pet_points p FROM users WHERE id = ?").get(userId) as { p: number }).p,
    pets: petsOf(userId),
    rolls: db.prepare("SELECT day, chance, won, CASE WHEN opened_at IS NULL THEN NULL ELSE species END species, opened_at FROM pet_rolls WHERE user_id = ? ORDER BY day").all(userId),
  };
}
