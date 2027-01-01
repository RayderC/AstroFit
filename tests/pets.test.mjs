import { test } from "node:test";
import assert from "node:assert/strict";
import { activity, addUser, db, exercise, pastLift } from "./helpers.mjs";

const pets = await import("../lib/pets.ts");
const { ART } = await import("../lib/petArt.ts");
const w = await import("../lib/repo/sessions.ts");
const r = await import("../lib/repo/pets.ts");
const { syncSession } = await import("../lib/repo/sync.ts");
const { setSetting } = await import("../lib/settings.ts");
const { HttpError } = await import("../lib/api.ts");

const bench = exercise("Bench Press", "barbell"), squat = exercise("Squat", "barbell"), run = activity("Running");
const refused = (fn, status = 400) => assert.throws(fn, e => e instanceof HttpError && e.status === status);
let n = 0;
const someone = () => addUser(`petty${++n}`);
const fresh = u => db.prepare("SELECT * FROM users WHERE id = ?").get(u.id);
const rolls = u => db.prepare("SELECT * FROM pet_rolls WHERE user_id = ? ORDER BY id").all(u.id);
const sets = (k, kg, reps = 10) => Array.from({ length: k }, () => [kg, reps]);
/** A fixed list of "random" numbers. */
const rng = (...a) => () => a.shift();
const give = (u, points) => db.prepare("UPDATE users SET pet_points = ? WHERE id = ?").run(points, u.id);

test("40 pets, each with art, colors and its own name", () => {
  assert.equal(pets.PETS.length, 40);
  assert.equal(new Set(pets.PETS.map(p => p.name)).size, 40);
  for (const p of pets.PETS) {
    const rows = ART[p.id]?.split("/");
    assert.ok(rows && rows.length <= 16, p.id);
    for (const row of rows) assert.match(row, /^([#+\-*oxm.]{8}|[#+\-*oxm.]{16})$/, p.id);
    for (const c of [...p.colors, ...p.shiny]) assert.match(c, /^#[0-9a-f]{6}$/, p.id);
    assert.notDeepEqual(p.colors, p.shiny);
  }
  for (const s of pets.STARTERS) assert.ok(pets.petById(s));
  assert.equal(Object.keys(ART).length, 41); // and the egg
});

test("odds: normal is a coin flip, more work and records help, cardio is lower", () => {
  const c = (kind, ratio, records, boost) => Math.round(pets.odds({ kind, ratio, records }, boost).chance * 100);
  assert.deepEqual([c("lift", 1, 0), c("lift", 0.5, 0), c("lift", 1.1, 1), c("lift", 2, 3), c("lift", 2, 9)], [50, 15, 65, 85, 85]);
  assert.deepEqual([c("cardio", 1, 0), c("cardio", 0.2, 0), c("cardio", 3, 3)], [30, 10, 55]);
  assert.deepEqual([c("lift", 1, 0, true), c("lift", 2, 3, true)], [65, 95]);
  const sum = o => Object.values(o).reduce((a, b) => a + b, 0);
  const plain = pets.rarityOdds(0), lucky = pets.rarityOdds(1.5);
  assert.ok(Math.abs(sum(plain) - 1) < 1e-9 && Math.abs(sum(lucky) - 1) < 1e-9);
  assert.ok(Math.abs(plain.legendary - 0.01) < 1e-9);
  assert.ok(lucky.legendary > 2 * plain.legendary && lucky.common < plain.common);
  // Counting a lot of eggs gives the same shares.
  const seen = {};
  for (let i = 0; i < 20000; i++) { const s = pets.pickSpecies(0, Math.random(), Math.random()); seen[s.rarity] = (seen[s.rarity] ?? 0) + 1; seen[s.id] = 1; }
  assert.ok(Math.abs(seen.common / 20000 - 0.55) < 0.02 && Math.abs(seen.rare / 20000 - 0.12) < 0.02);
  assert.equal(pets.pickSpecies(0, 0.999999, 0.999999).rarity, "legendary");
});

test("a workout is compared with others like it, not with every workout", () => {
  const u = someone();
  for (const d of [20, 16, 12]) { pastLift(u, d, bench, sets(4, 50)); pastLift(u, d - 1, squat, sets(4, 150)); }
  const e = sid => r.effort(u.id, sid);
  assert.ok(Math.abs(e(pastLift(u, 3, bench, sets(4, 50))).ratio - 1) < 1e-9);
  const big = e(pastLift(u, 2, bench, sets(4, 75)));
  assert.deepEqual([big.kind, big.records], ["lift", 1]);
  assert.ok(Math.abs(big.ratio - 1.5) < 1e-9);
  assert.equal(e(pastLift(u, 1, bench, [...sets(3, 50), [20, 10, "warmup"], [20, 10, "warmup"]])), null); // warm-ups don't make it count
  assert.equal(r.effort(u.id + 1000, 1), null);
});

test("cardio counts from ten minutes, against your usual distance", () => {
  const u = someone();
  const go = (days, s, m) => {
    const t = Date.now() - days * 86400_000;
    const sid = w.createSession(u, { startedAt: new Date(t).toISOString(), endedAt: new Date(t + s * 1000).toISOString() });
    w.updateCardio(u.id, w.addCardioBlock(u, sid, run), { durationS: s, distanceM: m, done: true });
    return r.effort(u.id, sid);
  };
  assert.equal(go(9, 599, 1000), null);
  assert.deepEqual(go(8, 1800, 5000), { kind: "cardio", ratio: 1, records: 1 }); // longer, further and a first 5K is one activity
});

test("one chance a day, even if the workout is deleted", () => {
  const u = someone();
  const a = pastLift(u, 0.2, bench, sets(4, 50));
  r.rollFor(u, a, "UTC", rng(0.49, 0, 0));
  assert.deepEqual([rolls(u).length, rolls(u)[0].won, rolls(u)[0].species], [1, 1, "blobbit"]);
  r.rollFor(u, a, "UTC", rng(0, 0, 0));
  const day = rolls(u)[0].day;
  db.prepare("DELETE FROM sessions WHERE id = ?").run(a);
  const b = pastLift(u, 0.19, bench, sets(4, 50));
  db.prepare("UPDATE pet_rolls SET day = ? WHERE user_id = ?").run(w.getSession(u, b).endedAt.slice(0, 10), u.id);
  r.rollFor(u, b, "UTC", rng(0, 0, 0));
  assert.equal(rolls(u).length, 1, day);
  assert.deepEqual(r.petResult(u, b), { state: "used" });
  // Too small doesn't use the chance up.
  const v = someone(), small = pastLift(v, 1, bench, sets(2, 50));
  r.rollFor(v, small, "UTC", rng(0, 0, 0));
  assert.deepEqual([rolls(v).length, r.petResult(v, small).state], [0, "small"]);
  const miss = pastLift(v, 1, bench, sets(5, 50));
  r.rollFor(v, miss, "UTC", rng(0.51));
  assert.deepEqual(r.petResult(v, miss), { state: "none", chance: 0.5 });
});

test("the day is the one where the person is", () => {
  const u = someone();
  const sid = pastLift(u, 2, bench, sets(4, 50));
  db.prepare("UPDATE sessions SET ended_at = '2026-12-31T03:30:00.000Z' WHERE id = ?").run(sid);
  r.rollFor(u, sid, "America/Toronto", rng(1));
  assert.equal(rolls(u)[0].day, "2026-12-30");
});

test("opening an egg: new pet, then points for a duplicate, same answer twice", () => {
  const u = someone(), other = someone();
  const ids = [3, 2].map(d => { const s = pastLift(u, d, bench, sets(4, 50)); r.rollFor(u, s, "UTC", rng(0, 0.6, 0)); return rolls(u).at(-1).id; });
  assert.equal(r.getPets(u).eggs.length, 2);
  assert.ok(!JSON.stringify(r.getPets(u)).includes("nebkit"), "the page isn't told what's inside");
  refused(() => r.openEgg(other.id, ids[0]), 404);
  assert.deepEqual(r.openEgg(u.id, ids[0]), { species: "nebkit", duplicate: false, points: 0 });
  assert.equal(r.getPets(u).buddy, "nebkit");
  for (let i = 0; i < 2; i++) assert.deepEqual(r.openEgg(u.id, ids[1]), { species: "nebkit", duplicate: true, points: 20 });
  assert.deepEqual([r.getPets(u).points, r.getPets(u).eggs.length, r.getPets(u).pets.length], [20, 0, 1]);
});

test("one starter each", () => {
  const u = someone();
  refused(() => r.petAction(u, { action: "starter", species: "galaxadon" }));
  r.petAction(u, { action: "starter", species: "flarelet" });
  refused(() => r.petAction(u, { action: "starter", species: "tidelet" }));
  assert.deepEqual([r.getPets(u).buddy, r.getPets(u).pets.length], ["flarelet", 1]);
});

test("points: buying, shiny colors and a boost, never below zero", () => {
  const u = someone();
  refused(() => r.petAction(u, { action: "buy", species: "blobbit" }));
  assert.equal(r.getPets(u).pets.length, 0, "a refused buy gives nothing");
  give(u, 50 + 60 + 30);
  r.petAction(u, { action: "buy", species: "blobbit" });
  refused(() => r.petAction(u, { action: "buy", species: "blobbit" }));
  refused(() => r.petAction(u, { action: "buy", species: "constructor" }));
  refused(() => r.petAction(u, { action: "shiny", species: "moonmoth" }), 404);
  r.petAction(u, { action: "shiny", species: "blobbit" });
  refused(() => r.petAction(u, { action: "shiny", species: "blobbit" }));
  assert.equal(r.getPets(u).pets[0].shiny, true);
  r.petAction(u, { action: "showShiny", species: "blobbit", on: false });
  assert.deepEqual([r.getPets(u).pets[0].shiny, r.getPets(u).pets[0].ownsShiny], [false, true]);
  r.petAction(u, { action: "boost" });
  refused(() => r.petAction(u, { action: "boost" }));
  assert.deepEqual([r.getPets(u).points, r.getPets(u).boost], [0, true]);
  r.rollFor(u, pastLift(u, 1, bench, sets(4, 50)), "UTC", rng(0.64, 0, 0));
  assert.deepEqual([rolls(u)[0].won, r.getPets(u).boost], [1, false]);
});

test("nicknames are trimmed, and only for your own pets", () => {
  const u = someone(), other = someone();
  r.petAction(u, { action: "starter", species: "nebkit" });
  r.petAction(u, { action: "name", species: "nebkit", nickname: "  Sir\n\u202eLiftsalot the Third of Nebula " });
  assert.equal(r.getPets(u).pets[0].nickname, "Sir Liftsalot the Th");
  refused(() => r.petAction(other, { action: "name", species: "nebkit", nickname: "x" }), 404);
  assert.deepEqual([r.viewPets(u.id).username, r.viewPets(u.id).pets.length], [u.username, 1]);
  assert.ok(r.getPets(other).others.some(o => o.id === u.id && o.count === 1));
  r.petAction(u, { action: "name", species: "nebkit", nickname: " " });
  assert.equal(r.getPets(u).pets[0].nickname, null);
  r.petAction(u, { action: "buddy", species: null });
  assert.equal(r.petStatus(fresh(u)).buddy, null);
});

test("off means off, for one person or the whole site, and nothing is lost", () => {
  const u = someone();
  r.petAction(u, { action: "starter", species: "nebkit" });
  db.prepare("UPDATE users SET pets_on = 0 WHERE id = ?").run(u.id);
  const off = fresh(u), sid = pastLift(u, 1, bench, sets(4, 50));
  r.rollFor(off, sid, "UTC", rng(0, 0, 0));
  assert.deepEqual([rolls(u).length, r.petStatus(off), r.petResult(off, sid)], [0, null, null]);
  refused(() => r.petAction(off, { action: "boost" }));
  refused(() => r.viewPets(u.id), 404);
  db.prepare("UPDATE users SET pets_on = 1 WHERE id = ?").run(u.id);
  setSetting("pets_off", "1");
  r.rollFor(fresh(u), sid, "UTC", rng(0, 0, 0));
  assert.deepEqual([rolls(u).length, r.petStatus(fresh(u))], [0, null]);
  setSetting("pets_off", null);
  assert.equal(r.petStatus(fresh(u)).buddy.species, "nebkit");
});

test("finishing rolls once, and a resend tells the same story", () => {
  const u = someone();
  const sid = w.createSession(u);
  w.addLiftBlock(u, sid, bench, { setsCount: 4 });
  const ops = w.getSession(u, sid).blocks[0].sets.map((s, i) => ({ t: "set", id: s.id, patch: { weightKg: 60, reps: 8, done: true }, key: `finishing-${i}`, at: Date.now() }));
  ops.push({ t: "finish", key: "finishing-end", at: Date.now() });
  const first = syncSession(u, sid, { ops, now: Date.now() }, "UTC");
  assert.ok(["egg", "none"].includes(first.finish.pet.state));
  assert.deepEqual(syncSession(u, sid, { ops, now: Date.now() }, "UTC"), first);
  assert.equal(rolls(u).length, 1);
  // Old workouts added later don't count.
  const v = someone();
  r.rollIfRecent(v, pastLift(v, 3, bench, sets(4, 50)), "UTC");
  assert.equal(rolls(v).length, 0);
  r.rollIfRecent(v, pastLift(v, 0.3, bench, sets(4, 50)), "UTC");
  assert.equal(rolls(v).length, 1);
});
