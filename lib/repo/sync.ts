import { db } from "../db";
import { bad, HttpError, int, numOrNull, type UserRow } from "../api";
import type { CardioDTO, PrevSet, SessionDTO, SetKind } from "../types";
import type { LocalIds, NewSet, Op } from "../workoutOps";
import type { PetResult } from "../pets";
import { setPrefs } from "./exercises";
import { petResult, rollSafely } from "./pets";
import {
  addCardioBlock, addLiftBlock, addSet, deleteBlock, deleteSet, finishedSummary, finishSession, getSession, moveBlock, ownBlock, ownSession,
  ownSet, pauseSession, toggleSuperset, updateBlock, updateCardio, updateSessionMeta, updateSet,
} from "./sessions";

const MAX_OPS = 500;
const CARDIO_NUMBERS = ["durationS", "distanceM", "elevationM", "avgHr", "calories"] as const;
const KINDS: SetKind[] = ["normal", "warmup", "drop", "failure"];

export type SyncResult = {
  /** Only sent when asked for, when something was refused, or when the workout was finished. */
  session?: SessionDTO;
  ids: LocalIds;
  /** Changes that couldn't be made, in words. The rest went through. */
  problems: string[];
  finish?: ReturnType<typeof finishedSummary> & { pet: PetResult | null };
};

const positive = (v: unknown) => {
  const n = numOrNull(v);
  if (n != null && n < 0) throw bad("Values can't be negative");
  return n;
};

/**
 * Applies changes made on a phone, in order. Each has a key, and one that's already been applied is skipped, so
 * the phone can send again whenever it didn't hear back. One refused change doesn't stop the others.
 */
export function syncSession(user: UserRow, sessionId: number, body: { ops?: unknown; now?: unknown; full?: unknown }, tz?: string | null): SyncResult {
  const s = ownSession(user.id, sessionId);
  const ops = body.ops as Op[];
  if (!Array.isArray(ops) || ops.length > MAX_OPS || !ops.every(o => o && typeof o === "object" && typeof o.key === "string" && o.key.length >= 8 && o.key.length <= 64)) {
    throw bad("Invalid changes");
  }
  // The phone's clock can be wrong, so only trust how long ago it says a change was.
  const phoneNow = Number(body.now) || Date.now();
  const when = (op: Op) => {
    const ms = Date.now() - Math.max(0, phoneNow - (Number(op.at) || phoneNow));
    return new Date(Math.max(Date.parse(s.started_at), ms)).toISOString();
  };

  const problems: string[] = [];
  let finished = false;
  const wasOpen = !s.ended_at;
  const seen = db.prepare("SELECT 1 FROM sync_ops WHERE session_id = ? AND op_key = ?");
  const mark = db.prepare("INSERT INTO sync_ops (session_id, op_key) VALUES (?, ?)");
  db.transaction(() => {
    for (const op of ops) {
      if (op.t === "finish") finished = true;
      if (seen.get(sessionId, op.key)) continue;
      try { db.transaction(() => apply(user, sessionId, op, when(op)))(); }
      catch (e) {
        if (!(e instanceof HttpError)) throw e;
        // Already removed somewhere else: nothing to do and nothing to tell.
        if (e.status !== 404) problems.push(e.message);
      }
      mark.run(sessionId, op.key);
    }
  })();

  const ended = !!ownSession(user.id, sessionId).ended_at;
  if (finished && ended && wasOpen) rollSafely(user, sessionId, tz);
  return {
    ids: localIds(sessionId), problems,
    ...(body.full || problems.length ? { session: getSession(user, sessionId) } : {}),
    ...(finished && ended ? { finish: { ...finishedSummary(user.id, sessionId), pet: petResult(user, sessionId) } } : {}),
  };
}

/** Which real row each of the phone's made-up ids became. */
export function localIds(sessionId: number): LocalIds {
  const ids: LocalIds = { blocks: {}, sets: {} };
  for (const r of db.prepare("SELECT kind, tmp, id FROM sync_ids WHERE session_id = ?").all(sessionId) as { kind: string; tmp: number; id: number }[]) {
    (r.kind === "block" ? ids.blocks : ids.sets)[r.tmp] = r.id;
  }
  return ids;
}

function apply(user: UserRow, sessionId: number, op: Op, at: string) {
  const real = (kind: "block" | "set", v: unknown) => {
    const id = int(v);
    if (id >= 0) return id;
    return (db.prepare("SELECT id FROM sync_ids WHERE session_id = ? AND kind = ? AND tmp = ?").get(sessionId, kind, id) as { id: number } | undefined)?.id ?? 0;
  };
  // Every change is to this workout, even if the person owns the other one too.
  const block = (v: unknown) => {
    const id = real("block", v);
    if (ownBlock(user.id, id).session_id !== sessionId) throw bad("That's in another workout");
    return id;
  };
  const set = (v: unknown) => {
    const id = real("set", v);
    if (ownSet(user.id, id).session_id !== sessionId) throw bad("That's in another workout");
    return id;
  };
  const remember = (kind: "block" | "set", tmp: unknown, id: number) => {
    const t = int(tmp);
    if (t >= 0) throw bad("Invalid id");
    db.prepare("INSERT OR REPLACE INTO sync_ids (session_id, kind, tmp, id) VALUES (?, ?, ?, ?)").run(sessionId, kind, t, id);
  };
  const cleanSets = (v: unknown): PrevSet[] => {
    if (!Array.isArray(v) || v.length > 60) throw bad("Invalid sets");
    return (v as NewSet[]).map(x => {
      if (!KINDS.includes(x?.kind)) throw bad("Invalid set type");
      return { kind: x.kind, weightKg: positive(x.weightKg), reps: positive(x.reps), durationS: positive(x.durationS) };
    });
  };
  const rememberSets = (blockId: number, sets: NewSet[]) => {
    const rows = db.prepare("SELECT id FROM sets WHERE block_id = ? ORDER BY position, id").all(blockId) as { id: number }[];
    rows.forEach((r, i) => remember("set", sets[i].tmp, r.id));
  };

  switch (op.t) {
    case "set": {
      const p = op.patch ?? {};
      updateSet(user.id, set(op.id), {
        kind: p.kind,
        weightKg: p.weightKg !== undefined ? positive(p.weightKg) : undefined,
        reps: p.reps !== undefined ? positive(p.reps) : undefined,
        durationS: p.durationS !== undefined ? positive(p.durationS) : undefined,
        done: p.done !== undefined ? !!p.done : undefined,
      }, at);
      return;
    }
    case "addSet": return remember("set", op.tmp, addSet(user.id, block(op.block)));
    case "delSet": return deleteSet(user.id, set(op.id));
    case "addLift": {
      if (!Array.isArray(op.items) || !op.items.length || op.items.length > 60) throw bad("Pick an exercise");
      const group = op.group == null ? null : int(op.group, "superset");
      for (const i of op.items) {
        const id = addLiftBlock(user, sessionId, int(i.exerciseId, "exercise"), { superset: group, sets: cleanSets(i.sets) });
        remember("block", i.tmp, id);
        rememberSets(id, i.sets);
      }
      return;
    }
    case "swap": {
      const id = block(op.id);
      updateBlock(user, id, { exerciseId: int(op.exerciseId, "exercise"), sets: cleanSets(op.sets) });
      // Nothing was replaced if it was the same exercise already.
      const rows = db.prepare("SELECT COUNT(*) c FROM sets WHERE block_id = ?").get(id) as { c: number };
      if (rows.c === op.sets.length) rememberSets(id, op.sets);
      return;
    }
    case "addCardio": return remember("block", op.tmp, addCardioBlock(user, sessionId, int(op.activityTypeId, "activity")));
    case "cardio": {
      const p = op.patch ?? {}, c: Partial<CardioDTO> = {};
      for (const k of CARDIO_NUMBERS) if (p[k] !== undefined) c[k] = positive(p[k]);
      if (p.route !== undefined) c.route = p.route;
      if (p.done !== undefined) c.done = !!p.done;
      return updateCardio(user.id, block(op.id), c);
    }
    case "block": {
      const p = op.patch ?? {};
      return updateBlock(user, block(op.id), {
        restS: p.restS !== undefined ? numOrNull(p.restS) : undefined, saveRestDefault: !!p.saveRestDefault,
        repMin: p.repMin !== undefined ? numOrNull(p.repMin) : undefined, repMax: p.repMax !== undefined ? numOrNull(p.repMax) : undefined,
      });
    }
    case "move": return moveBlock(user.id, block(op.id), op.dir === "up" ? "up" : "down");
    case "superset": return toggleSuperset(user.id, block(op.id), int(op.group, "superset"));
    case "delBlock": return deleteBlock(user.id, block(op.id));
    case "note": {
      const ex = int(op.exerciseId, "exercise");
      if (!db.prepare("SELECT 1 FROM blocks WHERE session_id = ? AND exercise_id = ?").get(sessionId, ex)) return;
      setPrefs(user.id, ex, { note: op.note ? String(op.note).slice(0, 500) : null });
      return;
    }
    case "pause": return pauseSession(user.id, sessionId, true, at);
    case "resume": return pauseSession(user.id, sessionId, false, at);
    case "meta": return updateSessionMeta(user.id, sessionId, { name: op.name, notes: op.notes, startedAt: op.startedAt, endedAt: op.endedAt });
    case "finish": {
      // Finished on another device first. That one counts.
      if (ownSession(user.id, sessionId).ended_at) return;
      finishSession(user, sessionId, at);
      return;
    }
    default: throw bad("Unknown change");
  }
}
