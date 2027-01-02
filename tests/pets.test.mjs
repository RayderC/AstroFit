import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { activity, addUser, db, DIR, exercise, pastLift } from "./helpers.mjs";

const pets = await import("../lib/pets.ts");
const f = await import("../lib/petFile.ts");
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
// The smallest PNG there is, with a different ending each time so every picture is its own.
const PNG = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==";
const pic = x => ({ src: "data:image/png;base64," + Buffer.concat([Buffer.from(PNG, "base64"), Buffer.from(String(x))]).toString("base64"), pixel: true });
const form = (name, workouts) => ({ name, blurb: "", art: pic(name), shiny: null, motion: null, workouts });
const sets1 = [{ id: "one", name: "One", on: true }, { id: "two", name: "Two", on: true }];
const FILE = { app: "astrofit-pets", version: 1, sets: sets1, pets: [
  { id: "blobbit", set: "one", rarity: "common", forms: [form("Blobbit", 2), form("Blobbor", 1), form("Blobbking")] },
  { id: "moonmoth", set: "one", rarity: "common", forms: [form("Moonmoth")] },
  { id: "nebkit", set: "one", rarity: "uncommon", forms: [form("Nebkit")] },
  { id: "rocko", set: "one", rarity: "rare", forms: [form("Rocko")] },
  { id: "wisp", set: "one", rarity: "epic", forms: [form("Wisp")] },
  { id: "galaxadon", set: "two", rarity: "legendary", forms: [form("Galaxadon")] },
] };
f.importPets(FILE);
const pool = () => pets.hatchable(f.library());
const opened = o => ({ species: o.species, duplicate: o.duplicate, points: o.points });

/** A fixed list of "random" numbers. */
const rng = (...a) => () => a.shift();
const give = (u, points) => db.prepare("UPDATE users SET pet_points = ? WHERE id = ?").run(points, u.id);

test("the pet file: one readable file, checked before it's used", () => {
  const p = path.join(DIR, "pets", "pets.json");
  const disk = JSON.parse(fs.readFileSync(p, "utf8"));
  assert.deepEqual([disk.app, disk.pets.length, disk.pets[0].forms[0].art.src], ["astrofit-pets", 6, FILE.pets[0].forms[0].art.src]);
  assert.match(f.library().pets[0].forms[0].art.src, /^\/api\/pets\/art\/[0-9a-f]{32}$/);
  assert.equal(f.petImage(f.library().pets[0].forms[0].art.src.split("/").pop()).type, "image/png");
  assert.deepEqual(f.importPets(JSON.parse(f.petFileText())), { added: 0, updated: 6 }); // a shared copy changes nothing
  assert.deepEqual(JSON.parse(f.petFileText()), disk);
  const broken = change => { const x = structuredClone(FILE); change(x); return () => f.importPets(x); };
  for (const change of [x => { x.app = "other"; }, x => { x.pets[0].forms = []; }, x => { x.pets[0].set = "none"; }, x => { x.pets[0].rarity = "constructor"; },
    x => { x.pets[0].forms[0].workouts = 0; }, x => { x.pets[1].id = "blobbit"; }, x => { x.version = 99; }, x => { x.pets[0].forms[1].from = 1; }, x => { x.pets[0].forms[2].from = -1; },
    x => { x.pets[0].forms[0].art.src = "data:image/png;base64," + Buffer.from("<svg onload=alert(1)>").toString("base64"); },
    x => { x.pets[0].forms[0].art.src = "https://example.com/a.png"; }]) refused(broken(change));
  // Edited by hand: picked up as it is. Damaged: the last good pets stay, and nothing is saved over it.
  const good = fs.readFileSync(p, "utf8");
  fs.writeFileSync(p, good.replace('"Rocko"', '"Rockso"'));
  assert.equal(f.petById("rocko").forms[0].name, "Rockso");
  fs.writeFileSync(p, good.slice(0, 500));
  assert.equal(f.library().pets.length, 6);
  assert.ok(f.editorState().error);
  refused(() => f.saveSet({ name: "New" }));
  assert.equal(fs.readFileSync(p, "utf8").length, 500);
  fs.writeFileSync(p, good);
  assert.equal(f.editorState().error, null);
});

test("the editor: make, change and delete pets and sets", () => {
  f.saveSet({ name: "Three" });
  const set = f.library().sets.at(-1);
  const id = f.savePet({ set: set.id, rarity: "rare", forms: [{ ...form("Newt", 3), motion: "float" }, { ...form("Newton"), motion: "toString" }] });
  assert.deepEqual(f.petById(id).forms.map(x => x.motion), ["float", null]);
  refused(() => f.deleteSet(set.id));
  // Saved again with links to its pictures, as the editor does.
  const p = structuredClone(f.petById(id));
  p.forms[0].name = "Newty";
  f.savePet(p);
  assert.deepEqual([f.petById(id).forms[0].name, f.petById(id).forms[0].art.src], ["Newty", p.forms[0].art.src]);
  refused(() => f.savePet({ ...p, forms: [{ ...p.forms[0], art: { src: "/api/pets/art/nope" } }] }));
  f.deletePet(id); f.deleteSet(set.id);
  assert.deepEqual([f.library().sets.length, f.library().pets.length], [2, 6]);
});

test("only sets that are on can hatch or be bought", () => {
  const u = someone();
  give(u, 1500);
  f.saveSet({ id: "two", on: false });
  assert.ok(!pool().some(p => p.id === "galaxadon"));
  assert.equal(pets.pickPet(pool(), 0, 0.999999, 0.5).id, "wisp"); // the rarest there is
  refused(() => r.petAction(u, { action: "buy", species: "galaxadon" }));
  f.saveSet({ id: "two", on: true });
  r.petAction(u, { action: "buy", species: "galaxadon" });
  f.saveSet({ id: "two", on: false });
  assert.equal(r.getPets(u).pets.length, 1, "you keep the ones you have");
  f.saveSet({ id: "two", on: true });
  assert.equal(pets.pickPet([], 0, 0, 0), null);
});

test("a buddy evolves after enough workouts, one a day", () => {
  const u = someone();
  r.petAction(u, { action: "starter" }, rng(0, 0));
  const go = d => { const s = pastLift(u, d, bench, sets(4, 50)); r.rollFor(u, s, "UTC", rng(0.99)); return r.petResult(u, s); };
  const pet = () => { const p = r.getPets(u).pets[0]; return [p.level, p.look.name, p.next]; };
  assert.deepEqual(pet(), [1, "Blobbit", { done: 0, need: 2, choose: null }]);
  assert.equal(go(9).evolved, undefined);
  go(9); // the same day again
  assert.deepEqual(pet(), [1, "Blobbit", { done: 1, need: 2, choose: null }]);
  const e = go(8).evolved;
  assert.deepEqual([e.from, e.look.name, e.level], ["Blobbit", "Blobbor", 2]);
  r.petAction(u, { action: "buddy", species: null });
  go(7);
  assert.deepEqual(pet(), [2, "Blobbor", { done: 0, need: 1, choose: null }]);
  r.petAction(u, { action: "buddy", species: "blobbit" });
  go(6); go(5);
  assert.deepEqual(pet(), [3, "Blobbking", null]);
  // Another one from an egg is a duplicate, whatever level yours is.
  const s = pastLift(u, 3, bench, sets(4, 50));
  r.rollFor(u, s, "UTC", rng(0, 0, 0));
  assert.deepEqual(opened(r.openEgg(u.id, r.petResult(u, s).rollId)), { species: "blobbit", duplicate: true, points: 10 });
});

test("a pet with branches waits for you to choose", () => {
  f.importPets({ ...FILE, pets: [{ id: "forky", set: "one", rarity: "common", forms: [form("Forky", 2), { ...form("Left", 1), from: 0 }, { ...form("Right"), from: 0 }, { ...form("Lefter"), from: 1 }] }] });
  const u = someone(), other = someone();
  for (const x of [u, other]) { give(x, 50); r.petAction(x, { action: "buy", species: "forky" }); }
  const go = d => { const s = pastLift(u, d, bench, sets(4, 50)); r.rollFor(u, s, "UTC", rng(0.99)); return r.petResult(fresh(u), s); };
  const pet = () => { const p = r.getPets(u).pets[0]; return [p.form, p.level, p.look.name, p.next]; };
  const evolve = to => r.petAction(u, { action: "evolve", species: "forky", to });
  assert.equal(go(9).choose, undefined);
  refused(() => evolve(1)); // not ready
  const ready = go(8);
  assert.deepEqual([ready.choose, ready.evolved], ["Forky", undefined]);
  go(7); // keeps waiting
  assert.deepEqual(pet(), [0, 1, "Forky", { done: 2, need: 2, choose: [1, 2] }]);
  for (const to of [0, 3, 9, "1", null]) refused(() => evolve(to));
  evolve(1);
  assert.deepEqual(pet(), [1, 2, "Left", { done: 0, need: 1, choose: null }]);
  refused(() => evolve(2)); // no changing your mind
  const e = go(6).evolved; // skips over Right, which is not in its line
  assert.deepEqual([e.from, e.look.name, e.level, pet()], ["Left", "Lefter", 3, [3, 3, "Lefter", null]]);
  f.deletePet("forky");
});

test("deleted pets: hidden, back if the pet is, and eggs that held one still open", () => {
  const u = someone();
  const s = pastLift(u, 2, bench, sets(4, 50));
  r.rollFor(u, s, "UTC", rng(0, 0, 0.9));
  give(u, 250);
  r.petAction(u, { action: "buy", species: "rocko" });
  assert.equal(rolls(u)[0].species, "moonmoth");
  f.deletePet("moonmoth"); f.deletePet("rocko");
  assert.deepEqual([r.getPets(u).pets.length, r.petStatus(fresh(u)).buddy], [0, null]);
  assert.ok(f.petById(r.openEgg(u.id, rolls(u)[0].id).species));
  f.importPets(FILE);
  assert.ok(r.getPets(u).pets.some(p => p.species === "rocko"));
});

test("with no pets there are no eggs, and nothing breaks", () => {
  const u = someone(), all = f.library().pets.map(p => p.id);
  all.forEach(f.deletePet);
  const s = pastLift(u, 2, bench, sets(4, 50));
  r.rollFor(u, s, "UTC", rng(0, 0, 0));
  assert.deepEqual([r.petResult(u, s), r.petStatus(fresh(u)).ready], [{ state: "empty" }, false]);
  refused(() => r.petAction(u, { action: "starter" }));
  f.importPets(FILE);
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
  const some = pets.rarityOdds(0, ["common", "legendary"]);
  assert.ok(Math.abs(some.common - 55 / 56) < 1e-9 && some.rare === 0);
  // Counting a lot of eggs gives the same shares.
  const seen = {};
  for (let i = 0; i < 20000; i++) { const s = pets.pickPet(pool(), 0, Math.random(), Math.random()); seen[s.rarity] = (seen[s.rarity] ?? 0) + 1; seen[s.id] = 1; }
  assert.ok(Math.abs(seen.common / 20000 - 0.55) < 0.02 && Math.abs(seen.rare / 20000 - 0.12) < 0.02);
  assert.equal(pets.pickPet(pool(), 0, 0.999999, 0.999999).rarity, "legendary");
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
  assert.ok(!JSON.stringify(r.getPets(u).eggs).includes("nebkit"), "the page isn't told what's inside");
  refused(() => r.openEgg(other.id, ids[0]), 404);
  assert.deepEqual(opened(r.openEgg(u.id, ids[0])), { species: "nebkit", duplicate: false, points: 0 });
  assert.equal(r.getPets(u).buddy, "nebkit");
  for (let i = 0; i < 2; i++) assert.deepEqual(opened(r.openEgg(u.id, ids[1])), { species: "nebkit", duplicate: true, points: 20 });
  assert.deepEqual([r.getPets(u).points, r.getPets(u).eggs.length, r.getPets(u).pets.length], [20, 0, 1]);
});

test("an egg can hatch shiny, and a shiny duplicate colors the one you have", () => {
  const u = someone(), v = someone();
  const egg = d => { const s = pastLift(u, d, bench, sets(4, 50)); r.rollFor(u, s, "UTC", rng(0, 0.6, 0)); return rolls(u).at(-1).id; };
  const mine = () => { const p = r.getPets(u).pets[0]; return [p.ownsShiny, p.shiny]; };
  const a = egg(4), b = egg(3), c = egg(2);
  assert.equal(r.openEgg(u.id, a, rng(pets.SHINY_CHANCE)).shiny, false);
  assert.deepEqual(mine(), [false, false]);
  const got = r.openEgg(u.id, b, rng(0));
  assert.deepEqual([got.shiny, got.duplicate, got.points, mine()], [true, true, 20, [true, true]]);
  assert.deepEqual(r.openEgg(u.id, b, rng(0.9)), got); // the same answer twice
  assert.equal(r.openEgg(u.id, c, rng(0.9)).shiny, false);
  assert.deepEqual(mine(), [true, true], "a plain one never takes the colors away");
  assert.equal(r.petAction(v, { action: "starter" }, rng(0, 0, 0)).shiny, true);
  assert.deepEqual([r.petAction(v, { action: "starter" }, rng(0)).shiny, r.getPets(v).pets[0].shiny], [true, true]);
});

test("one free first egg, random, with the same answer twice", () => {
  const u = someone(), v = someone(), w2 = someone();
  const got = { species: "galaxadon", duplicate: false, points: 0 };
  // Asking for a species changes nothing: it's always random.
  assert.deepEqual(opened(r.petAction(u, { action: "starter", species: "nebkit" }, rng(0.995, 0))), got);
  assert.deepEqual(opened(r.petAction(u, { action: "starter" }, rng(0, 0))), got);
  assert.deepEqual([r.getPets(u).buddy, r.getPets(u).pets.length], ["galaxadon", 1]);
  assert.equal(r.petAction(v, { action: "starter" }, rng(0, 0)).species, "blobbit");
  give(w2, 50);
  r.petAction(w2, { action: "buy", species: "blobbit" });
  refused(() => r.petAction(w2, { action: "starter" }));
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
  r.petAction(u, { action: "starter" }, rng(0.6, 0));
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
  r.petAction(u, { action: "starter" }, rng(0.6, 0));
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
