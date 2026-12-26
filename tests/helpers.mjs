// A throwaway database for one test file. Import this before anything from lib/.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { after } from "node:test";

export const DIR = fs.mkdtempSync(path.join(os.tmpdir(), "astrofit-test-"));
process.env.DATABASE_PATH = path.join(DIR, "test.db");
process.env.BACKUP_DIR = path.join(DIR, "backups");

const dbm = await import("../lib/db.ts");
export const db = dbm.db;
after(() => { dbm.closeDb(); fs.rmSync(DIR, { recursive: true, force: true }); });

export function addUser(name, isAdmin = 0) {
  const id = Number(db.prepare("INSERT INTO users (username, password, is_admin) VALUES (?, 'x', ?)").run(name, isAdmin).lastInsertRowid);
  db.prepare("UPDATE users SET weight_unit = 'kg', distance_unit = 'km' WHERE id = ?").run(id);
  return db.prepare("SELECT * FROM users WHERE id = ?").get(id);
}

export const exercise = (name, equipment) => db.prepare("SELECT id FROM exercises WHERE name = ? AND equipment = ? AND is_builtin = 1").get(name, equipment).id;
export const activity = name => db.prepare("SELECT id FROM activity_types WHERE name = ? AND is_builtin = 1").get(name).id;

const ago = (days, plusS = 0) => new Date(Date.now() - days * 86400_000 + plusS * 1000).toISOString();

/** A finished workout from `days` ago with one exercise. Each set is [kg, reps, kind]. */
export function pastLift(user, days, exerciseId, sets, { repMin = null, repMax = null } = {}) {
  const sid = Number(db.prepare("INSERT INTO sessions (user_id, name, started_at, ended_at) VALUES (?, 'Past', ?, ?)").run(user.id, ago(days), ago(days, 3600)).lastInsertRowid);
  const bid = Number(db.prepare("INSERT INTO blocks (session_id, kind, position, exercise_id, rep_min, rep_max) VALUES (?, 'lift', 0, ?, ?, ?)").run(sid, exerciseId, repMin, repMax).lastInsertRowid);
  sets.forEach(([kg, reps, kind = "normal"], i) => db.prepare("INSERT INTO sets (block_id, position, kind, weight_kg, reps, done) VALUES (?, ?, ?, ?, ?, 1)").run(bid, i, kind, kg, reps));
  return sid;
}
