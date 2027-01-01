// Every change to a workout, as plain data. The workout page applies a change to its own copy right away with
// applyOp(), keeps it on the phone until the server has it, and sends it to lib/repo/sync.ts. Both sides must
// agree on what each change does: tests/offline.test.mjs runs the same changes through both and compares.
import type {
  BlockDTO, CardioDTO, LiftBlockDTO, OfflineKit, PrevSet, SessionDTO, SessionSummary, SetDTO,
} from "./types";

/** Blocks and sets made on the phone get a random negative id. The server remembers which real row each became. */
export const tmpId = () => -(1 + Math.floor(Math.random() * 2 ** 48));

export type NewSet = PrevSet & { tmp: number };
export type SetPatch = Partial<Pick<SetDTO, "kind" | "weightKg" | "reps" | "durationS" | "done">>;
export type BlockPatch = { repMin?: number | null; repMax?: number | null; restS?: number | null; saveRestDefault?: boolean };

export type OpBody =
  | { t: "set"; id: number; patch: SetPatch }
  | { t: "addSet"; block: number; tmp: number }
  | { t: "delSet"; id: number }
  | { t: "addLift"; items: { tmp: number; exerciseId: number; sets: NewSet[] }[]; group: number | null }
  | { t: "swap"; id: number; exerciseId: number; sets: NewSet[] }
  | { t: "addCardio"; tmp: number; activityTypeId: number }
  | { t: "cardio"; id: number; patch: Partial<CardioDTO> }
  | { t: "block"; id: number; patch: BlockPatch }
  | { t: "move"; id: number; dir: "up" | "down" }
  | { t: "superset"; id: number; group: number }
  | { t: "delBlock"; id: number }
  | { t: "note"; exerciseId: number; note: string | null }
  | { t: "pause" } | { t: "resume" }
  | { t: "meta"; name?: string; notes?: string | null; startedAt?: string; endedAt?: string }
  | { t: "finish" };

/** `key` makes sending a change twice harmless. `at` is when it happened, by the phone's clock (ms). */
export type Op = OpBody & { key: string; at: number };

/** The server works out more than the phone can for these (previous sets, suggestions), so ask for the workout back. */
export const needsFresh = (op: OpBody) => ["addLift", "swap", "addCardio", "block", "note", "superset", "meta", "resume"].includes(op.t);

const emptyCardio: CardioDTO = { durationS: null, distanceM: null, elevationM: null, avgHr: null, calories: null, route: null, done: false };
const positions = <T extends { position: number }>(a: T[]) => a.map((x, i) => (x.position === i ? x : { ...x, position: i }));
const toSets = (sets: NewSet[]): SetDTO[] => sets.map((s, i) => ({
  id: s.tmp, position: i, kind: s.kind, weightKg: s.weightKg, reps: s.reps, durationS: s.durationS, rpe: null, done: false,
}));

/** What a new exercise starts with: last time's sets, or three empty ones if it's never been done. */
export function startingSets(kit: OfflineKit | null, exerciseId: number): NewSet[] {
  const sets = kit?.kits.find(k => k.exerciseId === exerciseId)?.sets
    ?? Array.from({ length: 3 }, (): PrevSet => ({ kind: "normal", weightKg: null, reps: null, durationS: null }));
  return sets.map(s => ({ ...s, tmp: tmpId() }));
}

function liftBlock(kit: OfflineKit | null, id: number, exerciseId: number, sets: NewSet[], group: number | null): LiftBlockDTO | null {
  const found = kit?.exercises.find(e => e.id === exerciseId);
  if (!found) return null;
  const { timesDone: _n, lastDone: _d, ...exercise } = found;
  const k = kit!.kits.find(x => x.exerciseId === exerciseId);
  return {
    id, kind: "lift", position: 0, superset: group, exercise,
    repMin: k?.repMin ?? null, repMax: k?.repMax ?? null, restS: k?.restS ?? kit!.restDefault,
    notes: null, stickyNote: k?.stickyNote ?? null, sets: toSets(sets),
    previous: k?.previous ?? [], suggestion: k?.suggestion ?? null, bestE1rmKg: k?.bestE1rmKg ?? null,
  };
}

/** A group of one isn't a superset. */
function tidyGroup(blocks: BlockDTO[], group: number | null): BlockDTO[] {
  if (group == null || blocks.filter(b => b.superset === group).length > 1) return blocks;
  return blocks.map(b => (b.superset === group ? { ...b, superset: null } as BlockDTO : b));
}

function toggleSuperset(blocks: BlockDTO[], id: number, newGroup: number): BlockDTO[] {
  const i = blocks.findIndex(b => b.id === id);
  const b = blocks[i], next = blocks[i + 1];
  if (!b) return blocks;
  const put = (pick: (x: BlockDTO, n: number) => boolean, g: number | null) =>
    blocks.map((x, n) => (x.kind === "lift" && pick(x, n) ? { ...x, superset: g } : x));
  if (b.superset != null && next?.superset === b.superset) {
    const old = b.superset;
    const tail = blocks.filter((x, n) => n > i && x.superset === old).length;
    return tidyGroup(put((x, n) => n > i && x.superset === old, tail > 1 ? newGroup : null), old);
  }
  if (b.kind !== "lift" || next?.kind !== "lift") return blocks;
  const group = b.superset ?? next.superset ?? newGroup;
  const oldNext = next.superset;
  return put((x, n) => n === i || n === i + 1 || (oldNext != null && x.superset === oldNext), group);
}

/** The workout after one change. A change to something that's gone leaves it as it was. */
export function applyOp(s: SessionDTO, op: Op, kit: OfflineKit | null): SessionDTO {
  const at = new Date(op.at).toISOString();
  const lifts = (f: (b: LiftBlockDTO) => LiftBlockDTO) => ({ ...s, blocks: s.blocks.map(b => (b.kind === "lift" ? f(b) : b)) });
  switch (op.t) {
    case "set":
      return lifts(b => (b.sets.some(x => x.id === op.id) ? { ...b, sets: b.sets.map(x => (x.id === op.id ? { ...x, ...op.patch } : x)) } : b));
    case "addSet":
      return lifts(b => {
        if (b.id !== op.block) return b;
        const last = b.sets[b.sets.length - 1];
        return { ...b, sets: [...b.sets, {
          id: op.tmp, position: b.sets.length, kind: "normal", weightKg: last?.weightKg ?? null, reps: last?.reps ?? null,
          durationS: last?.durationS ?? null, rpe: null, done: false,
        }] };
      });
    case "delSet":
      return lifts(b => (b.sets.some(x => x.id === op.id) ? { ...b, sets: positions(b.sets.filter(x => x.id !== op.id)) } : b));
    case "addLift": {
      const added = op.items.map(i => liftBlock(kit, i.tmp, i.exerciseId, i.sets, op.group)).filter(b => b !== null);
      return { ...s, blocks: positions([...s.blocks, ...added]) };
    }
    case "swap":
      return lifts(b => {
        if (b.id !== op.id) return b;
        const n = liftBlock(kit, b.id, op.exerciseId, op.sets, b.superset);
        return n ? { ...n, position: b.position, repMin: b.repMin, repMax: b.repMax, notes: b.notes } : b;
      });
    case "addCardio": {
      const activity = kit?.activities.find(a => a.id === op.activityTypeId);
      if (!activity) return s;
      return { ...s, blocks: positions([...s.blocks, {
        id: op.tmp, kind: "cardio", position: 0, superset: null, activity, notes: null, cardio: emptyCardio,
        previous: kit!.previousCardio[activity.id] ?? null,
      }]) };
    }
    case "cardio":
      return { ...s, blocks: s.blocks.map(b => (b.id === op.id && b.kind === "cardio" ? { ...b, cardio: { ...b.cardio, ...op.patch } } : b)) };
    case "block":
      return lifts(b => {
        if (b.id !== op.id) return b;
        const { saveRestDefault: _, restS, ...range } = op.patch;
        return { ...b, ...range, ...(restS != null ? { restS } : {}) };
      });
    case "move": {
      const i = s.blocks.findIndex(b => b.id === op.id);
      const j = op.dir === "up" ? i - 1 : i + 1;
      if (i < 0 || j < 0 || j >= s.blocks.length) return s;
      const blocks = [...s.blocks];
      [blocks[i], blocks[j]] = [blocks[j], blocks[i]];
      return { ...s, blocks: positions(blocks) };
    }
    case "superset":
      return { ...s, blocks: toggleSuperset(s.blocks, op.id, op.group) };
    case "delBlock": {
      const gone = s.blocks.find(b => b.id === op.id);
      if (!gone) return s;
      return { ...s, blocks: positions(tidyGroup(s.blocks.filter(b => b !== gone), gone.superset)) };
    }
    case "note":
      return lifts(b => (b.exercise.id === op.exerciseId ? { ...b, stickyNote: op.note } : b));
    case "pause":
      return s.pausedAt || s.endedAt ? s : { ...s, pausedAt: at };
    case "resume":
      return resume(s, op.at);
    case "meta":
      return {
        ...s, name: op.name !== undefined ? op.name.trim().slice(0, 100) || s.name : s.name,
        notes: op.notes !== undefined ? op.notes || null : s.notes,
        startedAt: op.startedAt ?? s.startedAt, endedAt: s.endedAt ? op.endedAt ?? s.endedAt : s.endedAt,
      };
    case "finish": {
      if (s.endedAt) return s;
      const blocks = s.blocks
        .map(b => (b.kind === "lift" ? { ...b, sets: positions(b.sets.filter(x => x.done)) } : b))
        .filter(b => (b.kind === "lift" ? b.sets.length > 0 : b.cardio.done));
      if (!blocks.length) return s;
      return { ...resume(s, op.at), endedAt: at, blocks };
    }
  }
}

function resume(s: SessionDTO, atMs: number): SessionDTO {
  if (!s.pausedAt) return s;
  return { ...s, pausedAt: null, pausedS: s.pausedS + Math.max(0, Math.round((atMs - Date.parse(s.pausedAt)) / 1000)) };
}

/** The finish screen's numbers, worked out on the phone. */
export function localSummary(s: SessionDTO): SessionSummary {
  const sets = s.blocks.flatMap(b => (b.kind === "lift" ? b.sets.filter(x => x.done && x.kind !== "warmup") : []));
  const cardio = s.blocks.flatMap(b => (b.kind === "cardio" && b.cardio.done ? [b.cardio] : []));
  const sum = (a: (number | null)[]) => a.reduce<number>((t, v) => t + (v ?? 0), 0);
  return {
    id: s.id, name: s.name, startedAt: s.startedAt, endedAt: s.endedAt, source: s.source,
    durationS: Math.max(0, Math.round((Date.parse(s.endedAt ?? new Date().toISOString()) - Date.parse(s.startedAt)) / 1000 - s.pausedS)),
    liftSets: sets.length, volumeKg: sum(sets.map(x => (x.weightKg ?? 0) * (x.reps ?? 0))),
    cardioS: sum(cardio.map(c => c.durationS)), cardioM: sum(cardio.map(c => c.distanceM)),
    exercises: s.blocks.map(b => (b.kind === "lift" ? b.exercise.displayName : b.activity.name)),
    hasLift: sets.length > 0, hasCardio: cardio.length > 0,
  };
}

/** Typing over the same set or cardio entry again just updates the change that's still waiting. */
export function addToQueue(queue: Op[], op: Op, sending: (key: string) => boolean): Op[] {
  const last = queue[queue.length - 1];
  if (last && !sending(last.key) && (op.t === "set" || op.t === "cardio") && last.t === op.t && last.id === op.id) {
    return [...queue.slice(0, -1), { ...op, patch: { ...last.patch, ...op.patch } } as Op];
  }
  return [...queue, op];
}

/** Gives blocks and sets back the ids this phone already uses for them, so nothing on screen is rebuilt mid-tap. */
export function keepLocalIds(s: SessionDTO, ids: LocalIds): SessionDTO {
  const back = (m: Record<number, number>) => new Map(Object.entries(m).map(([tmp, real]) => [real, Number(tmp)]));
  const blocks = back(ids.blocks), sets = back(ids.sets);
  if (!blocks.size && !sets.size) return s;
  return { ...s, blocks: s.blocks.map(b => {
    const id = blocks.get(b.id) ?? b.id;
    return b.kind === "lift" ? { ...b, id, sets: b.sets.map(x => ({ ...x, id: sets.get(x.id) ?? x.id })) } : { ...b, id };
  }) };
}

/** Made-up id → real id. */
export type LocalIds = { blocks: Record<number, number>; sets: Record<number, number> };
