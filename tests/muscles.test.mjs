import { test } from "node:test";
import assert from "node:assert/strict";
import { addUser, db } from "./helpers.mjs";

const { musclesFor } = await import("../lib/muscleGuess.ts");
const { migrate } = await import("../lib/db.ts");
const { MUSCLES } = await import("../lib/exerciseSeed.ts");
const si = await import("../lib/repo/strongImport.ts");

test("known names get valid muscles, unknown ones get none", () => {
  for (const n of ["Chest Fly", "Calf Press on Seated Leg Press", "Low row", "Hip Abductor", "Shoulder Press (Plate Loaded)", "Calf Press on Leg Press",
    "Hip Adductor", "Plank shoulder tap", "Superman", "Step back Lunge", "High row", "Chest Dip (Assisted)", "Iso-Lateral Chest Press", "Seated Leg Press"]) {
    const m = musclesFor(n);
    assert.ok(m?.primary.length, n);
    for (const x of [...m.primary, ...m.secondary]) assert.ok(MUSCLES.some(y => y.id === x), `${n}: ${x}`);
  }
  assert.equal(musclesFor("Zercher Thing"), null);
  assert.equal(musclesFor("constructor"), null);
});

test("migration 9 fills blanks and leaves chosen muscles alone", () => {
  const u = addUser("muscles1");
  const add = (name, p = "[]") => Number(db.prepare("INSERT INTO exercises (name, equipment, primary_muscles, created_by) VALUES (?, 'other', ?, ?)").run(name, p, u.id).lastInsertRowid);
  const fly = add("Chest Fly"), own = add("Low row", '["traps"]'), odd = add("Zercher Thing");
  // Put back the version 8 layout that migration 9 and later expect.
  db.exec("DROP TABLE pets; DROP TABLE pet_rolls");
  for (const c of ["pets_on", "pet_points", "pet_boost", "pet_buddy"]) db.exec(`ALTER TABLE users DROP COLUMN ${c}`);
  db.pragma("user_version = 8");
  migrate(db);
  const get = id => db.prepare("SELECT primary_muscles p FROM exercises WHERE id = ?").get(id).p;
  assert.deepEqual([get(fly), get(own), get(odd)], ['["chest"]', '["traps"]', "[]"]);
});

test("a Strong import gives a new exercise its muscles", () => {
  const u = addUser("muscles2");
  const csv = "Date,Workout Name,Duration,Exercise Name,Set Order,Weight,Reps,Distance,Seconds\n2026-01-15 18:00:00,Legs,45m,Seated Leg Press (Machine),1,95,5,0,0\n";
  si.commitStrong(u.id, { csv, tz: "UTC", weightUnit: "lb", distanceUnit: "mi", mapping: {} });
  assert.equal(db.prepare("SELECT primary_muscles p FROM exercises WHERE created_by = ?").get(u.id).p, '["quads","glutes"]');
});
