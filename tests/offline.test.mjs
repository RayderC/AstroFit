import { test } from "node:test";
import assert from "node:assert/strict";
import { activity, addUser, db, exercise, pastLift } from "./helpers.mjs";

const w = await import("../lib/repo/sessions.ts");
const { syncSession, localIds } = await import("../lib/repo/sync.ts");
const { applyOp, addToQueue, keepLocalIds, startingSets, tmpId } = await import("../lib/workoutOps.ts");
const { HttpError } = await import("../lib/api.ts");

const bench = exercise("Bench Press", "barbell"), squat = exercise("Squat", "barbell"), row = exercise("Bent Over Row", "barbell");
const run = activity("Running");
const refused = (fn, status = 400) => assert.throws(fn, e => e instanceof HttpError && e.status === status);
let n = 0, k = 0;
const someone = () => addUser(`offline${++n}`);
const op = (body, at = Date.now()) => ({ ...body, key: `key-${String(++k).padStart(6, "0")}`, at });

/** A phone: applies each change to its own copy and keeps it for later. */
function phone(u, sid) {
  const kit = JSON.parse(JSON.stringify(w.offlineKit(u)));
  const p = {
    kit, s: JSON.parse(JSON.stringify(w.getSession(u, sid))), queue: [],
    do(body, at) { const o = op(body, at); p.s = applyOp(p.s, o, kit); p.queue.push(o); return o; },
    add(ids, group = null) { return p.do({ t: "addLift", group, items: ids.map(exerciseId => ({ tmp: tmpId(), exerciseId, sets: startingSets(kit, exerciseId) })) }); },
    send(extra = {}) { return syncSession(u, sid, JSON.parse(JSON.stringify({ ops: p.queue, now: Date.now(), full: true, ...extra }))); },
  };
  return p;
}
const same = (p, r) => assert.deepEqual(JSON.parse(JSON.stringify(p.s)), JSON.parse(JSON.stringify(keepLocalIds(r.session, r.ids))));

test("a whole workout logged offline ends up the same on the server", () => {
  const u = someone();
  pastLift(u, 3, bench, [[40, 5, "warmup"], [60, 8], [60, 8]], { repMin: 5, repMax: 8 });
  pastLift(u, 3, row, [[50, 10], [50, 9]]);
  const sid = w.createSession(u);
  w.addLiftBlock(u, sid, bench, { setsCount: 3 });
  const p = phone(u, sid);

  // Log and edit the exercise that was there, then add more.
  const [a, b] = p.s.blocks[0].sets;
  p.do({ t: "set", id: a.id, patch: { done: true } });
  p.do({ t: "set", id: b.id, patch: { weightKg: 65, reps: 7, done: true } });
  p.do({ t: "addSet", block: p.s.blocks[0].id, tmp: tmpId() });
  const extra = p.s.blocks[0].sets.at(-1);
  p.do({ t: "set", id: extra.id, patch: { weightKg: 55, kind: "drop", done: true } });
  p.do({ t: "delSet", id: p.s.blocks[0].sets[2].id });
  p.add([row, squat], 77);
  const [, r, q] = p.s.blocks;
  assert.deepEqual(r.sets.map(s => [s.weightKg, s.reps]), [[50, 10], [50, 9]]);
  assert.deepEqual(q.sets.map(s => [s.weightKg, s.reps]), [[null, null], [null, null], [null, null]]);
  p.do({ t: "set", id: r.sets[0].id, patch: { done: true } });
  p.do({ t: "set", id: q.sets[1].id, patch: { weightKg: 100, reps: 5, done: true } });
  p.do({ t: "move", id: q.id, dir: "up" });
  p.do({ t: "addCardio", tmp: tmpId(), activityTypeId: run });
  p.do({ t: "cardio", id: p.s.blocks.at(-1).id, patch: { durationS: 600, distanceM: 2000, done: true } });
  p.do({ t: "meta", name: " Gym basement ", notes: "No signal" });
  p.do({ t: "note", exerciseId: row, note: "Seat 4" });
  const res = p.send();
  assert.deepEqual(res.problems, []);
  same(p, res);
  assert.equal(p.s.blocks.length, 4);

  p.queue = [];
  p.do({ t: "finish" });
  const done = p.send();
  assert.equal(done.finish.summary.liftSets, 4);
  assert.equal(done.finish.summary.cardioM, 2000);
  assert.ok(done.finish.records.some(x => x.label === "Heaviest weight"));
  assert.deepEqual(p.s.blocks.map(x => x.id), keepLocalIds(done.session, done.ids).blocks.map(x => x.id));
});

test("sending the same changes twice changes nothing", () => {
  const u = someone();
  const sid = w.createSession(u);
  const p = phone(u, sid);
  p.add([bench]);
  p.do({ t: "addSet", block: p.s.blocks[0].id, tmp: tmpId() });
  p.do({ t: "set", id: p.s.blocks[0].sets[3].id, patch: { weightKg: 50, reps: 5, done: true } });
  p.do({ t: "finish" });
  const first = p.send(), again = p.send();
  assert.deepEqual(again, first);
  assert.ok(again.finish);
  assert.equal(db.prepare("SELECT COUNT(*) c FROM blocks WHERE session_id = ?").get(sid).c, 1);
  // A later reply-less resend that also holds something new only does the new part.
  p.do({ t: "addSet", block: p.s.blocks[0].id, tmp: tmpId() });
  assert.equal(p.send().session.blocks[0].sets.length, 2);
});

test("supersets link, split and tidy the same way on both sides", () => {
  const u = someone();
  const sid = w.createSession(u);
  const p = phone(u, sid);
  p.add([bench]); p.add([squat]); p.add([row]); p.add([bench]);
  const id = i => p.s.blocks[i].id;
  const steps = [
    { t: "superset", id: id(0), group: 11 }, { t: "superset", id: id(2), group: 22 }, { t: "superset", id: id(1), group: 33 },
    { t: "superset", id: id(1), group: 44 }, { t: "superset", id: id(2), group: 55 }, { t: "superset", id: id(0), group: 66 },
    { t: "superset", id: id(1), group: 77 }, { t: "superset", id: id(0), group: 88 }, { t: "delBlock", id: id(1) }, { t: "delBlock", id: id(0) },
  ];
  for (const s of steps) { p.do(s); same(p, p.send()); }
  assert.deepEqual(p.s.blocks.map(b => b.superset), [null, null]);
});

test("rep range, rest and swapping an exercise match", () => {
  const u = someone();
  pastLift(u, 2, squat, [[100, 5], [100, 5]]);
  const sid = w.createSession(u);
  const p = phone(u, sid);
  p.add([bench]);
  const b = p.s.blocks[0].id;
  p.do({ t: "block", id: b, patch: { restS: 120, saveRestDefault: true } });
  p.do({ t: "swap", id: b, exerciseId: squat, sets: startingSets(p.kit, squat) });
  same(p, p.send());
  assert.equal(p.s.blocks[0].sets.length, 2);
  p.do({ t: "block", id: b, patch: { repMin: 3, repMax: 5 } });
  const r = p.send();
  assert.deepEqual([r.session.blocks[0].repMin, r.session.blocks[0].repMax], [3, 5]);
});

test("times come from the phone, corrected for a wrong clock", () => {
  const u = someone();
  const start = Date.now() - 3600_000;
  const sid = w.createSession(u, { startedAt: new Date(start).toISOString() });
  const p = phone(u, sid);
  p.add([bench]);
  // This phone is a day ahead. It finished 20 minutes ago after a 10 minute pause.
  const skew = 86400_000, phoneNow = Date.now() + skew;
  p.do({ t: "set", id: p.s.blocks[0].sets[0].id, patch: { weightKg: 60, reps: 5, done: true } }, phoneNow - 2400_000);
  p.do({ t: "pause" }, phoneNow - 2400_000);
  p.do({ t: "finish" }, phoneNow - 1200_000);
  const { summary } = p.send({ now: phoneNow }).finish;
  assert.ok(Math.abs(Date.parse(summary.endedAt) - (Date.now() - 1200_000)) < 3000);
  assert.ok(Math.abs(summary.durationS - 1200) <= 2, `${summary.durationS}`);
  const doneAt = db.prepare("SELECT done_at FROM sets WHERE done = 1 AND block_id IN (SELECT id FROM blocks WHERE session_id = ?)").get(sid).done_at;
  assert.ok(Math.abs(Date.parse(doneAt) - (Date.now() - 2400_000)) < 3000);
});

test("one refused change doesn't lose the others, and something already deleted is fine", () => {
  const u = someone();
  const sid = w.createSession(u);
  const p = phone(u, sid);
  p.add([bench]);
  const [a, b, c] = p.s.blocks[0].sets;
  p.do({ t: "set", id: a.id, patch: { weightKg: -5 } });
  p.do({ t: "set", id: b.id, patch: { weightKg: 60, reps: 5, done: true } });
  p.do({ t: "delSet", id: c.id });
  p.do({ t: "set", id: c.id, patch: { reps: 9 } });
  const r = p.send({ full: false });
  assert.deepEqual(r.problems, ["Values can't be negative"]);
  assert.deepEqual(r.session.blocks[0].sets.map(s => [s.weightKg, s.done]), [[null, false], [60, true]]);
  // Finishing an empty workout is refused, and the workout stays open.
  const u2 = someone(), sid2 = w.createSession(u2), p2 = phone(u2, sid2);
  p2.add([bench]); p2.do({ t: "finish" });
  const r2 = p2.send();
  assert.equal(r2.problems.length, 1);
  assert.equal(r2.finish, undefined);
  assert.equal(r2.session.endedAt, null);
  assert.equal(p2.s.endedAt, null);
});

test("changes can't reach another person's workout, or another workout of yours", () => {
  const u = someone(), other = someone();
  const mine = w.createSession(u), theirs = w.createSession(other);
  const tb = w.addLiftBlock(other, theirs, bench, { setsCount: 1 });
  const ts = w.getSession(other, theirs).blocks[0].sets[0].id;
  refused(() => syncSession(other, mine, { ops: [] }), 404);
  const before = JSON.stringify(w.getSession(other, theirs));
  const r = syncSession(u, mine, { ops: [op({ t: "set", id: ts, patch: { reps: 99 } }), op({ t: "delBlock", id: tb }), op({ t: "cardio", id: tb, patch: {} })] });
  assert.deepEqual(r.problems, []);
  assert.equal(JSON.stringify(w.getSession(other, theirs)), before);
  const old = pastLift(u, 1, bench, [[60, 5]]);
  const oldSet = w.getSession(u, old).blocks[0].sets[0].id;
  assert.deepEqual(syncSession(u, mine, { ops: [op({ t: "delSet", id: oldSet })] }).problems, ["That's in another workout"]);
  for (const ops of [null, {}, [null], [{ t: "set" }], [{ key: "short", t: "pause" }], Array(501).fill(op({ t: "pause" }))]) refused(() => syncSession(u, mine, { ops }));
  assert.deepEqual(syncSession(u, mine, { ops: [op({ t: "nonsense" }), op({ t: "addSet", block: 1, tmp: 5 })] }).problems.length, 1);
  assert.deepEqual(localIds(mine), { blocks: {}, sets: {} });
});

test("typing over the same set again updates the waiting change", () => {
  const a = op({ t: "set", id: 1, patch: { weightKg: 60 } }), b = op({ t: "set", id: 1, patch: { done: true } }), c = op({ t: "set", id: 2, patch: { done: true } });
  const idle = () => false;
  let q = addToQueue([], a, idle);
  q = addToQueue(q, b, idle);
  assert.deepEqual([q.length, q[0].patch, q[0].key], [1, { weightKg: 60, done: true }, b.key]);
  assert.equal(addToQueue(q, c, idle).length, 2);
  // One that's being sent right now is left alone.
  assert.equal(addToQueue([a], b, key => key === a.key).length, 2);
});
