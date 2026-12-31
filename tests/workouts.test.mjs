import { test } from "node:test";
import assert from "node:assert/strict";
import { activity, addUser, db, exercise, pastLift } from "./helpers.mjs";

const w = await import("../lib/repo/sessions.ts");
const { HttpError } = await import("../lib/api.ts");
const bench = exercise("Bench Press", "barbell"), squat = exercise("Squat", "barbell"), row = exercise("Bent Over Row", "barbell");
const refused = (fn, status = 400) => assert.throws(fn, e => e instanceof HttpError && e.status === status);
let n = 0;
const someone = () => addUser(`person${++n}`);
const blockOf = (u, sid, i = 0) => w.getSession(u, sid).blocks[i];

test("log a workout and finish it: unticked sets go, ticked ones stay", () => {
  const u = someone();
  const sid = w.createSession(u, { name: " Push " });
  const b = w.addLiftBlock(u, sid, bench, { setsCount: 3 });
  w.addLiftBlock(u, sid, squat, { setsCount: 2 });
  const [a, , c] = blockOf(u, sid).sets;
  w.updateSet(u.id, a.id, { weightKg: 60, reps: 8, done: true });
  w.updateSet(u.id, c.id, { weightKg: 62.5, reps: 6, done: true });
  const { summary, records } = w.finishSession(u, sid);
  assert.deepEqual([summary.name, summary.liftSets, summary.volumeKg], ["Push", 2, 60 * 8 + 62.5 * 6]);
  assert.deepEqual(records, []); // the first time isn't a record
  const s = w.getSession(u, sid);
  assert.deepEqual(s.blocks.map(x => x.id), [b]);
  assert.ok(s.endedAt);
  refused(() => w.finishSession(u, sid));
});

test("finishing with nothing ticked is refused and loses nothing", () => {
  const u = someone();
  const sid = w.createSession(u);
  w.addLiftBlock(u, sid, bench, { setsCount: 3 });
  w.updateSet(u.id, blockOf(u, sid).sets[0].id, { weightKg: 60, reps: 8 });
  refused(() => w.finishSession(u, sid));
  assert.equal(blockOf(u, sid).sets.length, 3);
  assert.equal(blockOf(u, sid).sets[0].weightKg, 60);
});

test("only one workout at a time, but past ones can still be added", () => {
  const u = someone();
  const sid = w.createSession(u);
  refused(() => w.createSession(u));
  w.createSession(u, { startedAt: "2026-01-01T10:00:00.000Z", endedAt: "2026-01-01T11:00:00.000Z" });
  assert.equal(w.activeSession(u.id).id, sid);
});

test("nobody can see or change someone else's workout", () => {
  const u = someone(), other = someone();
  const sid = w.createSession(u);
  const lift = w.addLiftBlock(u, sid, bench, { setsCount: 1 });
  const cardio = w.addCardioBlock(u, sid, activity("Running"));
  const set = blockOf(u, sid).sets[0].id;
  const before = JSON.stringify(w.getSession(u, sid));
  for (const fn of [
    () => w.getSession(other, sid), () => w.finishSession(other, sid), () => w.pauseSession(other.id, sid, true),
    () => w.updateSessionMeta(other.id, sid, { name: "x" }), () => w.addLiftBlock(other, sid, bench), () => w.addCardioBlock(other, sid, activity("Running")),
    () => w.updateBlock(other, lift, { notes: "x" }), () => w.deleteBlock(other.id, lift), () => w.moveBlock(other.id, lift, "down"),
    () => w.toggleSuperset(other.id, lift), () => w.addSet(other.id, lift), () => w.updateSet(other.id, set, { reps: 1 }),
    () => w.deleteSet(other.id, set), () => w.updateCardio(other.id, cardio, { durationS: 1 }), () => w.recordsIn(other.id, sid),
  ]) refused(fn, 404);
  assert.equal(JSON.stringify(w.getSession(u, sid)), before);
  assert.deepEqual(w.listSessions(other.id, { finishedOnly: false }), []);
});

test("next time starts from last time, with the weight raised when earned", () => {
  const u = someone();
  pastLift(u, 3, bench, [[40, 5, "warmup"], [60, 8], [60, 8]], { repMin: 5, repMax: 8 });
  const sid = w.createSession(u);
  w.addLiftBlock(u, sid, bench, { setsCount: 3 });
  const b = blockOf(u, sid);
  assert.deepEqual(b.sets.map(s => [s.kind, s.weightKg, s.reps, s.done]),
    [["warmup", 40, 5, false], ["normal", 62.5, 5, false], ["normal", 62.5, 5, false], ["normal", 62.5, 5, false]]);
  assert.deepEqual([b.repMin, b.repMax, b.previous.length], [5, 8, 3]);
});

test("adding and removing sets keeps them in order", () => {
  const u = someone();
  const sid = w.createSession(u);
  const b = w.addLiftBlock(u, sid, bench, { setsCount: 2, targetWeightKg: 50, repMin: 8 });
  w.addSet(u.id, b);
  assert.deepEqual(blockOf(u, sid).sets.map(s => [s.position, s.weightKg, s.reps]), [[0, 50, 8], [1, 50, 8], [2, 50, 8]]);
  w.deleteSet(u.id, blockOf(u, sid).sets[0].id);
  assert.deepEqual(blockOf(u, sid).sets.map(s => s.position), [0, 1]);
  refused(() => w.updateSet(u.id, blockOf(u, sid).sets[0].id, { kind: "nonsense" }));
});

test("supersets link, split and tidy up after a deleted exercise", () => {
  const u = someone();
  const sid = w.createSession(u);
  const [a, b, c] = [bench, squat, row].map(e => w.addLiftBlock(u, sid, e, { setsCount: 1 }));
  const groups = () => w.getSession(u, sid).blocks.map(x => x.superset);
  w.toggleSuperset(u.id, a);
  w.toggleSuperset(u.id, b);
  assert.ok(groups()[0] != null && new Set(groups()).size === 1);
  w.toggleSuperset(u.id, a);
  assert.equal(groups()[0], null);
  assert.ok(groups()[1] != null && groups()[1] === groups()[2]);
  w.deleteBlock(u.id, c);
  assert.deepEqual(groups(), [null, null]);
  w.moveBlock(u.id, b, "up");
  assert.deepEqual(w.getSession(u, sid).blocks.map(x => [x.id, x.position]), [[b, 0], [a, 1]]);
  refused(() => w.toggleSuperset(u.id, a));
});

test("paused time doesn't count towards the workout", () => {
  const u = someone();
  const sid = w.createSession(u, { startedAt: new Date(Date.now() - 3600_000).toISOString() });
  w.addLiftBlock(u, sid, bench, { setsCount: 1 });
  w.updateSet(u.id, blockOf(u, sid).sets[0].id, { weightKg: 60, reps: 8, done: true });
  w.pauseSession(u.id, sid, true);
  db.prepare("UPDATE sessions SET paused_at = ? WHERE id = ?").run(new Date(Date.now() - 600_000).toISOString(), sid);
  // Finishing while paused ends the pause first.
  const { summary } = w.finishSession(u, sid);
  assert.ok(Math.abs(summary.durationS - 3000) <= 2, `${summary.durationS}`);
});

test("records are the ones you really beat", () => {
  const u = someone();
  pastLift(u, 5, bench, [[60, 8], [100, 1, "warmup"]]);
  const sid = pastLift(u, 1, bench, [[65, 3]]);
  assert.deepEqual(w.recordsIn(u.id, sid).map(r => r.label), ["Heaviest weight"]);
});

test("cardio records: further, longer and faster than before", () => {
  const u = someone();
  const go = (startedAt, durationS, distanceM) => {
    const sid = w.createSession(u, { startedAt, endedAt: new Date(Date.parse(startedAt) + durationS * 1000).toISOString() });
    w.updateCardio(u.id, w.addCardioBlock(u, sid, activity("Running")), { durationS, distanceM, done: true });
    return w.recordsIn(u.id, sid).map(r => r.label);
  };
  assert.deepEqual(go("2026-05-01T10:00:00.000Z", 1800, 5000), []);
  assert.deepEqual(go("2026-05-02T10:00:00.000Z", 1500, 5000).sort(), ["Best 1 mile", "Best 1K", "Best 5K", "Fastest pace"]);
  assert.deepEqual(go("2026-05-03T10:00:00.000Z", 2100, 6000), ["Longest distance", "Longest time"]);
});

test("a route can only hold numbers", () => {
  const u = someone();
  const sid = w.createSession(u);
  const b = w.addCardioBlock(u, sid, activity("Running"));
  refused(() => w.updateCardio(u.id, b, { route: [["<script>", 1, 2]] }));
  w.updateCardio(u.id, b, { route: [[45, -79, 0], [45.001, -79, 5000]] });
  assert.equal(blockOf(u, sid).cardio.route.length, 2);
});

test("a workout can't end before it starts", () => {
  const u = someone();
  const sid = pastLift(u, 1, bench, [[60, 5]]);
  refused(() => w.updateSessionMeta(u.id, sid, { startedAt: "2026-05-02T10:00:00Z", endedAt: "2026-05-01T10:00:00Z" }));
  refused(() => w.updateSessionMeta(u.id, sid, { startedAt: "not a date" }));
});

test("a routine turns into a workout in the same order", () => {
  const u = someone();
  const rid = Number(db.prepare("INSERT INTO routines (user_id, name) VALUES (?, 'Legs')").run(u.id).lastInsertRowid);
  db.prepare("INSERT INTO routine_blocks (routine_id, kind, position, exercise_id, sets_count, rep_min, rep_max, target_weight_kg) VALUES (?, 'lift', 0, ?, 4, 5, 8, 80)").run(rid, squat);
  db.prepare("INSERT INTO routine_blocks (routine_id, kind, position, activity_type_id, target_duration_s) VALUES (?, 'cardio', 1, ?, 600)").run(rid, activity("Rowing"));
  refused(() => w.startFromRoutine(someone(), rid), 404);
  const s = w.getSession(u, w.startFromRoutine(u, rid));
  assert.deepEqual([s.name, s.blocks[0].sets.length, s.blocks[0].sets[0].weightKg, s.blocks[1].cardio.durationS], ["Legs", 4, 80, 600]);
});

test("an unnamed workout is named by the user's clock, not the server's", () => {
  const u = someone();
  const named = (startedAt, tz) => w.getSession(u, w.createSession(u, { startedAt, endedAt: startedAt, tz })).name;
  const at = "2026-12-31T00:21:00.000Z"; // 7:21 PM in Toronto
  assert.equal(named(at, "America/Toronto"), "Evening Workout");
  assert.equal(named("2026-12-28T19:07:00.000Z", "America/Toronto"), "Afternoon Workout");
  assert.equal(named("2026-12-28T14:00:00.000Z", "America/Toronto"), "Morning Workout");
  assert.equal(named(at, "Not/AZone"), "Morning Workout");
  assert.equal(named(at), "Morning Workout");
});
