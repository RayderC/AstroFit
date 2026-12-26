import { test } from "node:test";
import assert from "node:assert/strict";
import zlib from "node:zlib";
import { addUser, db } from "./helpers.mjs";

const strong = await import("../lib/strong.ts");
const si = await import("../lib/repo/strongImport.ts");
const health = await import("../lib/healthImport.ts");
const cardio = await import("../lib/cardioImport.ts");
const TZ = "America/Toronto";
const count = (table, u) => db.prepare(`SELECT COUNT(*) n FROM ${table} WHERE user_id = ?`).get(u.id).n;

const CSV = `Date,Workout Name,Duration,Exercise Name,Set Order,Weight,Reps,Distance,Seconds,Notes,Workout Notes,RPE
2026-01-15 18:00:00,"Push, heavy",1h 5m,Bench Press (Barbell),W,45,10,0,0,,,
2026-01-15 18:00:00,"Push, heavy",1h 5m,Bench Press (Barbell),1,135,8,0,0,"said ""easy""
twice",,8
2026-01-15 18:00:00,"Push, heavy",1h 5m,Bench Press (Barbell),Rest Timer,0,0,0,120,,,
2026-01-15 18:00:00,"Push, heavy",1h 5m,Running,1,0,0,3,1500,,,
2026-07-15 18:00:00,Pull,45m,Zercher Thing (Barbell),1,95,5,0,0,,,
2026-07-15 18:00:00,Pull,45m,Zercher Thing (Barbell),2,0,0,0,0,,,
`;

test("a Strong file is read with its quotes, warm-ups, rests and time zone", () => {
  const f = strong.parseStrong("\uFEFF" + CSV.replace(/\n/g, "\r\n"), TZ);
  assert.deepEqual([f.workouts.length, f.restRows, f.emptySets, f.badDates], [2, 1, 1, 0]);
  const [push, pull] = f.workouts;
  assert.deepEqual([push.name, push.startedAt, push.durationS], ["Push, heavy", "2026-01-15T23:00:00.000Z", 3900]);
  assert.equal(pull.startedAt, "2026-07-15T22:00:00.000Z");
  const b = push.blocks[0];
  assert.deepEqual(b.sets.map(s => [s.kind, s.weight, s.reps, s.rpe]), [["warmup", 45, 10, null], ["normal", 135, 8, 8]]);
  assert.equal(b.restS, 120);
  assert.match(b.notes, /said "easy"\r?\ntwice/);
});

test("European files with semicolons and decimal commas", () => {
  const f = strong.parseStrong("Date;Workout Name;Exercise Name;Set Order;Weight (kg);Reps\n2026-01-15 18:00:00;A;Squat (Barbell);1;102,5;5\n", "UTC");
  assert.deepEqual([f.delimiter, f.weightUnit, f.workouts[0].blocks[0].sets[0].weight], [";", "kg", 102.5]);
});

test("odd files are explained rather than half imported", () => {
  assert.throws(() => strong.parseStrong("name,age\nbob,3\n", TZ), /Strong export/);
  assert.throws(() => strong.parseStrong("", TZ), /empty/);
  assert.deepEqual(["1h 5m", "45m", "30s", "1:05:00", "90", ""].map(strong.parseStrongDuration), [3900, 2700, 30, 3900, 90, 0]);
});

test("importing the same Strong file twice adds nothing the second time", () => {
  const u = addUser("strong1");
  const opts = { csv: CSV, tz: TZ, weightUnit: "lb", distanceUnit: "mi", mapping: {} };
  const first = si.commitStrong(u.id, opts);
  assert.deepEqual([first.imported, first.sets, first.cardio, first.createdExercises], [2, 3, 1, 1]);
  const kg = db.prepare("SELECT MAX(s.weight_kg) m FROM sets s JOIN blocks b ON b.id = s.block_id JOIN sessions e ON e.id = b.session_id WHERE e.user_id = ?").get(u.id).m;
  assert.ok(Math.abs(kg - 61.235) < 0.001);
  const run = db.prepare("SELECT c.* FROM cardio c JOIN blocks b ON b.id = c.block_id JOIN sessions e ON e.id = b.session_id WHERE e.user_id = ?").get(u.id);
  assert.deepEqual([run.duration_s, Math.round(run.distance_m)], [1500, 4828]);
  assert.equal(si.previewStrong(u.id, CSV, TZ).newWorkouts, 0);
  const again = si.commitStrong(u.id, opts);
  assert.deepEqual([again.imported, again.skipped], [0, 2]);
  assert.equal(count("sessions", u), 2);
});

test("a bad choice in the Strong import writes nothing at all", () => {
  const u = addUser("strong2"), other = addUser("strong3");
  const theirs = Number(db.prepare("INSERT INTO exercises (name, equipment, log_type, is_builtin, created_by) VALUES ('Secret', 'other', 'weight_reps', 0, ?)").run(other.id).lastInsertRowid);
  for (const target of ["nonsense", `ex:${theirs}`]) {
    assert.throws(() => si.commitStrong(u.id, { csv: CSV, tz: TZ, weightUnit: "lb", distanceUnit: "mi", mapping: { "Zercher Thing (Barbell)": target } }));
  }
  assert.equal(count("sessions", u), 0);
  assert.equal(db.prepare("SELECT COUNT(*) n FROM exercises WHERE created_by = ?").get(u.id).n, 0);
});

const phoneRun = {
  id: "ABC", name: "Outdoor Run", start: "2026-12-05 18:30:00 -0500", end: "2026-12-05 19:00:00 -0500", duration: 1800,
  distance: { qty: 5, units: "km" }, activeEnergyBurned: { qty: 1255.2, units: "kJ" }, avgHeartRate: { qty: 151.6 },
  route: [{ latitude: 45, longitude: -79, timestamp: "2026-12-05 18:30:00 -0500" }, { latitude: 45.01, longitude: -79, timestamp: "2026-12-05 18:40:00 -0500" }],
};

test("a run sent from the phone is saved once, in the right units", () => {
  const u = addUser("phone1");
  assert.deepEqual(health.ingestHealth(u.id, { data: { workouts: [phoneRun] } }), { imported: 1, skipped: 0, unreadable: 0 });
  const s = db.prepare("SELECT * FROM sessions WHERE user_id = ?").get(u.id);
  assert.deepEqual([s.started_at, s.ended_at], ["2026-12-05T23:30:00.000Z", "2026-12-06T00:00:00.000Z"]);
  const c = db.prepare("SELECT c.* FROM cardio c JOIN blocks b ON b.id = c.block_id WHERE b.session_id = ?").get(s.id);
  assert.deepEqual([c.duration_s, c.distance_m, c.calories, c.avg_hr, JSON.parse(c.route).length], [1800, 5000, 300, 152, 2]);
  // Sent again, and the same run arriving from Strava a minute off.
  assert.equal(health.ingestHealth(u.id, { workouts: [phoneRun] }).skipped, 1);
  assert.equal(cardio.saveIncoming(u.id, "strava", "9", { start: "2026-12-05T23:31:00Z", elapsedS: 1790, kind: "Run" }).reason, "duplicate");
  assert.equal(count("sessions", u), 1);
});

test("lifting and unreadable workouts from the phone are left out", () => {
  const u = addUser("phone2");
  const bad = [{ ...phoneRun, name: "Traditional Strength Training" }, { name: "Run" }, null, { ...phoneRun, start: "nope" }];
  assert.deepEqual(health.ingestHealth(u.id, { workouts: bad }), { imported: 0, skipped: 1, unreadable: 3 });
  assert.equal(count("sessions", u), 0);
});

test("a phone key works for its owner until it's replaced, removed or they're disabled", () => {
  const u = addUser("phone3");
  const first = health.newKey(u.id);
  assert.equal(health.userForKey(first), u.id);
  assert.equal(db.prepare("SELECT COUNT(*) n FROM import_keys WHERE key_hash = ?").get(first).n, 0);
  const second = health.newKey(u.id);
  assert.deepEqual([health.userForKey(first), health.userForKey(second), health.userForKey("af_guess"), health.userForKey(null)], [null, u.id, null, null]);
  db.prepare("UPDATE users SET disabled = 1 WHERE id = ?").run(u.id);
  assert.equal(health.userForKey(second), null);
  db.prepare("UPDATE users SET disabled = 0 WHERE id = ?").run(u.id);
  health.removeKey(u.id);
  assert.equal(health.userForKey(second), null);
});

const GPX = `<?xml version="1.0"?><gpx><trk><name>Ride &amp; coffee</name><type>cycling</type><trkseg>
<trkpt lat="45.0" lon="-79.0"><ele>100</ele><time>2026-06-01T10:00:00Z</time></trkpt>
<trkpt lat="45.01" lon="-79.0"><ele>110</ele><time>2026-06-01T10:05:00Z</time></trkpt>
</trkseg></trk></gpx>`;

test("GPX files are read, zipped or not, and other files are refused", async () => {
  for (const [name, bytes] of [["a.gpx", Buffer.from(GPX)], ["a.gpx.gz", zlib.gzipSync(GPX)]]) {
    const a = await cardio.parseActivityFile(name, bytes);
    assert.deepEqual([a.kind, a.name, a.start, a.elapsedS, a.elevationM, Math.round(a.distanceM)], ["cycling", "Ride & coffee", "2026-06-01T10:00:00.000Z", 300, 10, 1112]);
  }
  await assert.rejects(cardio.parseActivityFile("a.txt", Buffer.from("hello")), /GPX, TCX or FIT/);
  await assert.rejects(cardio.parseActivityFile("a.gpx", Buffer.from("<gpx></gpx>")), /no timed points/);
});

test("TCX files use the watch's own totals", async () => {
  const tcx = `<TrainingCenterDatabase><Activities><Activity Sport="Running"><Lap StartTime="x"><TotalTimeSeconds>290</TotalTimeSeconds><DistanceMeters>1000</DistanceMeters><Calories>70</Calories><Track>
<Trackpoint><Time>2026-06-01T10:00:00Z</Time><DistanceMeters>0</DistanceMeters><HeartRateBpm><Value>140</Value></HeartRateBpm></Trackpoint>
<Trackpoint><Time>2026-06-01T10:05:00Z</Time><DistanceMeters>998</DistanceMeters><HeartRateBpm><Value>160</Value></HeartRateBpm></Trackpoint>
</Track></Lap></Activity></Activities></TrainingCenterDatabase>`;
  const a = await cardio.parseActivityFile("run.tcx", Buffer.from(tcx));
  assert.deepEqual([a.movingS, a.elapsedS, a.distanceM, a.calories, a.avgHr, a.route], [290, 300, 1000, 70, 150, null]);
});

test("activity names from other apps", () => {
  assert.deepEqual(["Outdoor Run", "VirtualRide", "trail_running", "Hiking", "indoor_cycling", "Kitesurf"].map(cardio.activityNameFor),
    ["Running", "Stationary Bike", "Running", "Hiking", "Stationary Bike", "Kitesurf"]);
});
