import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import bcrypt from "bcryptjs";
import Database from "better-sqlite3";
import { DIR, db, exercise, pastLift } from "./helpers.mjs";

const users = await import("../lib/repo/users.ts");
const dbm = await import("../lib/db.ts");
const schema = await import("../lib/schema.ts");
const { backupConfig } = await import("../lib/backup.ts");
const core = await import("../lib/backupCore.ts");
const row = id => db.prepare("SELECT * FROM users WHERE id = ?").get(id);
const boss = users.createUser("Boss", "password1", true);

test("usernames and passwords are checked", () => {
  assert.equal(row(boss).username, "boss");
  assert.ok(bcrypt.compareSync("password1", row(boss).password));
  for (const [name, pw] of [["boss", "password1"], ["BOSS", "password1"], ["a", "password1"], ["bad name", "password1"], ["okname", "short"], ["okname", "x".repeat(73)], ["okname", null]]) {
    assert.throws(() => users.createUser(name, pw, false), undefined, `${name}`);
  }
});

test("there is always an admin left, and you can't lock yourself out", () => {
  const second = users.createUser("second", "password1", true);
  for (const change of [{ disabled: true }, { isAdmin: false }]) assert.throws(() => users.updateUser(boss, boss, change), /your own/);
  assert.throws(() => users.deleteUser(boss, boss), /your own/);
  users.updateUser(second, boss, { disabled: true });
  assert.throws(() => users.updateUser(boss, second, { isAdmin: false }), /at least one active admin/);
  assert.throws(() => users.deleteUser(boss, second), /at least one active admin/);
  users.updateUser(second, boss, { disabled: false });
  users.deleteUser(boss, second);
  assert.equal(row(second), undefined);
});

test("a new password signs out old sessions; a new name doesn't", () => {
  const id = users.createUser("sam", "password1", false);
  const v = row(id).token_version;
  users.updateUser(boss, id, { username: "samantha" });
  assert.equal(row(id).token_version, v);
  users.updateUser(boss, id, { password: "password2" });
  assert.equal(row(id).token_version, v + 1);
  // If one part is refused, none of it happens.
  assert.throws(() => users.updateUser(boss, id, { username: "changed", password: "short" }));
  assert.equal(row(id).username, "samantha");
});

test("deleting someone removes their workouts and nobody else's", () => {
  const bench = exercise("Bench Press", "barbell");
  const gone = users.createUser("gone", "password1", false);
  pastLift({ id: gone }, 1, bench, [[60, 5]]);
  const kept = pastLift({ id: boss }, 1, bench, [[70, 5]]);
  users.deleteUser(boss, gone);
  assert.deepEqual(db.prepare("SELECT id FROM sessions").all().map(s => s.id), [kept]);
  assert.equal(db.prepare("SELECT COUNT(*) n FROM sets").get().n, 1);
  assert.deepEqual(db.pragma("foreign_key_check"), []);
});

test("a database from the first version upgrades with its data intact", () => {
  const old = new Database(path.join(DIR, "old.db"));
  old.exec(schema.SCHEMA_V1);
  old.pragma("user_version = 1");
  schema.seedLibrary(old);
  old.prepare("INSERT INTO users (username, password, is_admin) VALUES ('early', 'x', 1)").run();
  old.prepare("INSERT INTO sessions (user_id, name, started_at, ended_at) VALUES (1, 'First', '2026-01-01T10:00:00.000Z', '2026-01-01T11:00:00.000Z')").run();
  const library = old.prepare("SELECT COUNT(*) n FROM exercises").get().n;
  dbm.migrate(old);
  dbm.migrate(old); // starting again changes nothing
  assert.equal(old.pragma("user_version", { simple: true }), dbm.SCHEMA_VERSION);
  assert.equal(old.prepare("SELECT name FROM sessions").get().name, "First");
  assert.equal(old.prepare("SELECT username FROM users").get().username, "early");
  assert.equal(old.prepare("SELECT COUNT(*) n FROM exercises").get().n, library);
  old.close();
});

test("a backup brings back what was deleted after it was made", async () => {
  const before = db.prepare("SELECT COUNT(*) n FROM sessions").get().n;
  assert.ok(before > 0);
  const { name } = await core.makeBackup(backupConfig);
  db.prepare("DELETE FROM sessions").run();
  await core.restore(backupConfig, core.backupPath(backupConfig, name));
  assert.equal(db.prepare("SELECT COUNT(*) n FROM sessions").get().n, before);
  assert.equal(db.pragma("quick_check", { simple: true }), "ok");
});

test("files that aren't usable backups are refused and the data stays", async () => {
  const before = db.prepare("SELECT COUNT(*) n FROM users").get().n;
  const junk = path.join(DIR, "junk.bin");
  fs.writeFileSync(junk, "not a backup");
  await assert.rejects(core.restore(backupConfig, junk));
  const file = path.join(DIR, "copy.db");
  const refuse = async (sql, why) => {
    fs.rmSync(file, { force: true });
    await db.backup(file);
    const d = new Database(file);
    d.exec(sql);
    d.close();
    assert.throws(() => backupConfig.validate(file), why);
  };
  await refuse(`PRAGMA user_version = ${dbm.SCHEMA_VERSION + 1}`, /newer AstroFit/);
  await refuse("UPDATE users SET is_admin = 0", /no admin/);
  assert.equal(core.backupPath(backupConfig, "../test.db"), null);
  assert.equal(db.prepare("SELECT COUNT(*) n FROM users").get().n, before);
});
