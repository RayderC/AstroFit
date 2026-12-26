import { test } from "node:test";
import assert from "node:assert/strict";
import { addUser, db, exercise, pastLift } from "./helpers.mjs";

const p = await import("../lib/progression.ts");
const bench = exercise("Bench Press", "barbell");
let n = 0;
const someone = () => addUser(`lifter${++n}`);
const range = { repMin: 5, repMax: 8 };
const next = (user, o = {}) => p.suggest(user.id, bench, { unit: "kg", ...o });

test("hitting the top of the range on every set earns more weight", () => {
  const u = someone();
  pastLift(u, 2, bench, [[60, 8], [60, 8], [60, 9]], range);
  const s = next(u);
  assert.deepEqual([s.status, s.lastWeightKg, s.nextWeightKg, s.stalled], ["increase", 60, 62.5, null]);
});

test("one short set means the same weight again", () => {
  const u = someone();
  pastLift(u, 2, bench, [[60, 8], [60, 7]], range);
  assert.deepEqual([next(u).status, next(u).nextWeightKg], ["build", 60]);
});

test("dropping below the range holds the weight", () => {
  const u = someone();
  pastLift(u, 2, bench, [[60, 8], [60, 4]], range);
  assert.deepEqual([next(u).status, next(u).nextWeightKg], ["hold", 60]);
});

test("warm-ups and lighter back-off sets don't decide it", () => {
  const u = someone();
  pastLift(u, 2, bench, [[100, 3, "warmup"], [60, 8], [60, 8], [50, 3]], range);
  assert.deepEqual([next(u).status, next(u).lastWeightKg], ["increase", 60]);
});

test("only your own latest finished workout counts", () => {
  const u = someone(), other = someone();
  pastLift(other, 1, bench, [[200, 8]], range);
  assert.equal(next(u), null);
  pastLift(u, 9, bench, [[80, 8]], range);
  const latest = pastLift(u, 2, bench, [[60, 6]], range);
  assert.equal(next(u).lastWeightKg, 60);
  assert.equal(next(u, { excludeSessionId: latest }).lastWeightKg, 80);
  const open = pastLift(u, 0, bench, [[150, 8]], range);
  db.prepare("UPDATE sessions SET ended_at = NULL WHERE id = ?").run(open);
  assert.equal(next(u).lastWeightKg, 60);
});

test("with no range set, it's worked out from the reps you usually do", () => {
  const u = someone();
  pastLift(u, 2, bench, [[60, 10], [60, 11], [60, 9]]);
  assert.deepEqual([next(u).repMin, next(u).repMax, next(u).inferred], [8, 12, true]);
  assert.deepEqual([5, 8, 12, 15, 25].map(p.rangeAround), [[3, 5], [5, 8], [8, 12], [12, 15], [15, 20]]);
});

test("three sessions without a new best suggests a lighter reset", () => {
  const u = someone();
  pastLift(u, 20, bench, [[100, 7]], range);
  pastLift(u, 15, bench, [[100, 6]], range);
  pastLift(u, 10, bench, [[100, 6]], range);
  assert.equal(next(u).stalled, null);
  pastLift(u, 5, bench, [[100, 6]], range);
  assert.deepEqual(next(u).stalled, { sessions: 3, resetWeightKg: 90 });
  assert.equal(p.sessionsSinceBest([]), 0);
  assert.equal(p.sessionsSinceBest([99.8, 100]), 0);
});

test("lower body goes up by more, and your own step wins", () => {
  const u = someone();
  const squat = exercise("Squat", "barbell");
  assert.equal(p.incrementFor(u.id, bench, "kg"), 2.5);
  assert.equal(p.incrementFor(u.id, squat, "kg"), 5);
  db.prepare("INSERT INTO exercise_prefs (user_id, exercise_id, increment_kg) VALUES (?, ?, 1)").run(u.id, bench);
  assert.equal(p.incrementFor(u.id, bench, "kg"), 1);
});

test("the ready list holds only lifts due for more weight", () => {
  const u = someone();
  pastLift(u, 3, bench, [[60, 8]], range);
  pastLift(u, 2, exercise("Squat", "barbell"), [[100, 6]], range);
  assert.deepEqual(p.readyToIncrease(u.id, "kg").map(r => r.exerciseId), [bench]);
});
