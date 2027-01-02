import Database from "better-sqlite3";
import fs from "fs";
import path from "path";
import { SCHEMA_V1, SCHEMA_V2, SCHEMA_V3, SCHEMA_V4, SCHEMA_V5, SCHEMA_V6, SCHEMA_V7, SCHEMA_V8, SCHEMA_V10, SCHEMA_V11, SCHEMA_V12, SCHEMA_V13, seedLibrary } from "./schema";
import { isV1Database, migrateFromV1 } from "./migrateV1";
import { musclesFor } from "./muscleGuess";

export const DB_PATH = process.env.DATABASE_PATH || path.join(process.cwd(), "astrofit.db");

export const nowIso = () => new Date().toISOString();

function open(): Database.Database {
  fs.mkdirSync(path.dirname(DB_PATH), { recursive: true });

  // A v1 AstroFit database gets backed up and converted before anything else touches it.
  if (fs.existsSync(DB_PATH) && isV1Database(DB_PATH)) {
    migrateFromV1(DB_PATH, migrate);
  }

  const db = new Database(DB_PATH);
  db.pragma("journal_mode = WAL");
  db.pragma("foreign_keys = ON");
  db.pragma("busy_timeout = 5000");
  migrate(db);
  return db;
}

const MIGRATIONS: ((db: Database.Database) => void)[] = [
  // 1: v2 schema
  db => { db.exec(SCHEMA_V1); },
  // 2: password changes end other sessions, and rest timer notifications
  db => { db.exec(SCHEMA_V2); },
  // 3: food diary
  db => { db.exec(SCHEMA_V3); },
  // 4: height, sex and birth year for personal plans
  db => { db.exec(SCHEMA_V4); },
  // 5: sign-in history
  db => { db.exec(SCHEMA_V5); },
  // 6: Strava link
  db => { db.exec(SCHEMA_V6); },
  // 7: phone import keys
  db => { db.exec(SCHEMA_V7); },
  // 8: Sign in with Amethyst links and role times
  db => { db.exec(SCHEMA_V8); },
  // 9: muscles for custom exercises that have none, where the name is a known one
  db => {
    const set = db.prepare("UPDATE exercises SET primary_muscles = ?, secondary_muscles = ? WHERE id = ?");
    const blank = db.prepare("SELECT id, name FROM exercises WHERE is_builtin = 0 AND primary_muscles = '[]' AND secondary_muscles = '[]'").all() as { id: number; name: string }[];
    for (const e of blank) {
      const m = musclesFor(e.name);
      if (m) set.run(JSON.stringify(m.primary), JSON.stringify(m.secondary), e.id);
    }
  },
  // 10: workout changes saved on a phone while offline
  db => { db.exec(SCHEMA_V10); },
  // 11: pets
  db => { db.exec(SCHEMA_V11); },
  // 12: pets made by the admin, which evolve
  db => { db.exec(SCHEMA_V12); },
  db => { db.exec(SCHEMA_V13); },
];

/** The schema version this build knows. A backup from a newer build can't be restored into it. */
export const SCHEMA_VERSION = MIGRATIONS.length;

export function migrate(db: Database.Database) {
  const current = db.pragma("user_version", { simple: true }) as number;
  for (let v = current; v < MIGRATIONS.length; v++) {
    db.transaction(() => {
      MIGRATIONS[v](db);
      db.pragma(`user_version = ${v + 1}`);
    })();
  }
  seedLibrary(db);
}

const g = globalThis as unknown as { __astrofitDb?: Database.Database };

/** Closes the database so a restore can swap the file. The next query opens it again. */
export function closeDb() {
  g.__astrofitDb?.close();
  g.__astrofitDb = undefined;
}

/**
 * Opens on first use, not on import. `next build` imports every route in parallel workers, and opening
 * there makes them race to switch one new file to WAL mode, failing the build with SQLITE_BUSY.
 */
export const db = new Proxy({} as Database.Database, {
  get(_target, prop) {
    const real = g.__astrofitDb ?? (g.__astrofitDb = open());
    const value = Reflect.get(real, prop);
    return typeof value === "function" ? value.bind(real) : value;
  },
});
