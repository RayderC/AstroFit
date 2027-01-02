// The pets you can hatch, and the odds. Shared by the server and the pages.

export type Rarity = "common" | "uncommon" | "rare" | "epic" | "legendary";

export const RARITIES: Record<Rarity, { label: string; color: string; weight: number; dup: number; cost: number; shiny: number }> = {
  // weight: share of eggs on a normal day (they add up to 100). dup: points for one you already have.
  // cost: points to buy one you're missing. shiny: points for the special colors.
  common: { label: "Common", color: "#94a3b8", weight: 55, dup: 10, cost: 50, shiny: 60 },
  uncommon: { label: "Uncommon", color: "#22c55e", weight: 27, dup: 20, cost: 100, shiny: 90 },
  rare: { label: "Rare", color: "#38bdf8", weight: 12, dup: 50, cost: 250, shiny: 150 },
  epic: { label: "Epic", color: "#c084fc", weight: 5, dup: 120, cost: 600, shiny: 250 },
  legendary: { label: "Legendary", color: "#fbbf24", weight: 1, dup: 300, cost: 1500, shiny: 400 },
};
export const RARITY_ORDER = Object.keys(RARITIES) as Rarity[];
export const BOOST_COST = 30;
export const NICKNAME_MAX = 20;

/** The most forms one pet can have, and the limits on what an admin types. */
export const MAX_FORMS = 12;
export const PET_NAME_MAX = 30;
export const BLURB_MAX = 140;
export const MAX_ART_BYTES = 512 * 1024;

/** How a pet moves when it's animated. Each has a .pet-<name> animation in globals.css. */
export const MOTIONS = { bounce: "Bounce", float: "Float", wiggle: "Wiggle", squash: "Squash" };
export type Motion = keyof typeof MOTIONS;

/** One picture. `src` is a link to it, or a data: URL when it's new. `pixel`: small art that should stay sharp when enlarged. */
export type Art = { src: string; pixel: boolean };
/** How a pet looks at one level. Without a shiny picture, the app shifts the colors of the normal one. `motion`: null keeps it still. */
export type Look = { name: string; blurb: string; art: Art; shiny: Art | null; motion: Motion | null };
/**
 * `from`: the place in `forms` of the one it evolves from, always an earlier one. Null for the first.
 * `workouts`: how many as your buddy until it evolves. 0 when nothing comes after it.
 */
export type PetForm = Look & { from: number | null; workouts: number };
/** forms[0] is level 1, the only one that comes out of eggs. Two forms from the same one are a choice. */
export type PetSpecies = { id: string; set: string; rarity: Rarity; forms: PetForm[] };
export type PetSet = { id: string; name: string; on: boolean };
export type PetLibrary = { sets: PetSet[]; pets: PetSpecies[] };

/** What can hatch or be bought right now. */
export const hatchable = (l: PetLibrary) => { const on = new Set(l.sets.filter(s => s.on).map(s => s.id)); return l.pets.filter(x => on.has(x.set)); };

/** How often an egg hatches shiny. */
export const SHINY_CHANCE = 1 / 50;

/** The places of the forms that `i` can evolve into. */
export const nextForms = (forms: PetForm[], i: number) => forms.flatMap((f, j) => (f.from === i ? [j] : []));
/** The places from the first form up to `i`. Its length is the level. */
export function formPath(forms: PetForm[], i: number): number[] {
  const out: number[] = [];
  for (let j: number | null = i; j != null; j = forms[j].from) out.unshift(j);
  return out;
}

export type Effort = {
  kind: "lift" | "cardio";
  /** This workout against your usual for the same kind: 1 is normal, 1.25 is a quarter more. */
  ratio: number;
  /** Exercises with a new record. */
  records: number;
};

const clamp = (n: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, n));

/** The chance of an egg, and how much likelier the rare ones are (0 to 1.5). */
export function odds(e: Effort, boost = false) {
  const rec = Math.min(3, e.records);
  const over = clamp(e.ratio - 1, -0.35, 0.25);
  // A normal lifting day is 50%, a great one 85%. Cardio is 30% to 55%.
  const base = e.kind === "lift" ? clamp(0.5 + over + rec * 0.05, 0.15, 0.85) : clamp(0.3 + over * 0.6 + rec * 0.05, 0.1, 0.55);
  const luck = Math.max(0, over) / 0.25 * 0.5 + rec / 3 * 0.5 + (boost ? 0.5 : 0);
  return { chance: Math.min(0.95, base + (boost ? 0.15 : 0)), luck };
}

/** How likely each rarity is once there's an egg. Adds up to 1, shared between the rarities that have a pet. */
export function rarityOdds(luck: number, have: Iterable<Rarity> = RARITY_ORDER): Record<Rarity, number> {
  const there = new Set(have);
  const pull: Record<Rarity, number> = { common: 1 - 0.35 * luck, uncommon: 1, rare: 1 + luck, epic: 1 + 1.5 * luck, legendary: 1 + 2 * luck };
  const w = RARITY_ORDER.map(r => (there.has(r) ? RARITIES[r].weight * pull[r] : 0));
  const sum = w.reduce((a, b) => a + b, 0) || 1;
  return Object.fromEntries(RARITY_ORDER.map((r, i) => [r, w[i] / sum])) as Record<Rarity, number>;
}

/** `a` and `b` are random numbers from 0 to 1. Null when there's nothing to pick from. */
export function pickPet(pool: PetSpecies[], luck: number, a: number, b: number): PetSpecies | null {
  if (!pool.length) return null;
  const o = rarityOdds(luck, pool.map(x => x.rarity));
  let left = a, rarity = pool[0].rarity;
  for (const r of RARITY_ORDER) { if (!o[r]) continue; rarity = r; left -= o[r]; if (left < 0) break; }
  const some = pool.filter(x => x.rarity === rarity);
  return some[Math.min(some.length - 1, Math.floor(b * some.length))];
}

// ── What the API sends ──

export type PetDTO = {
  species: string; rarity: Rarity; look: Look; nickname: string | null; shiny: boolean; ownsShiny: boolean; gotAt: string;
  /** `form` is its place in the species' forms, `level` how many forms it has been. */
  form: number; level: number;
  /** Workouts as your buddy so far, out of how many until it evolves. Null at a last form. `choose`: it's ready, and you pick one of these. */
  next: { done: number; need: number; choose: number[] | null } | null;
};
/** A pet that just reached its next form. */
export type Evolved = { from: string; rarity: Rarity; look: Look; level: number; shiny: boolean };
/** What finishing a workout did. `small`: too short to count. `used`: today's chance was already taken. `empty`: no pets to hatch. */
/** `choose`: the name of your buddy when it's ready and you have to pick what it becomes. */
export type PetResult = { evolved?: Evolved; choose?: string } & (
  | { state: "egg"; rollId: number; opened: boolean }
  | { state: "none"; chance: number }
  | { state: "small" } | { state: "used" } | { state: "empty" });
export type OpenedEgg = { species: string; rarity: Rarity; look: Look; shiny: boolean; duplicate: boolean; points: number };
export type PetsDTO = {
  pets: PetDTO[]; points: number; boost: boolean; buddy: string | null;
  eggs: { id: number; day: string }[];
  others: { id: number; username: string; count: number }[];
  library: PetLibrary;
};
/** The admin's editor. `file` is where it's kept on the server, `error` is why that file can't be read. */
export type PetEditorDTO = PetLibrary & { file: string; error: string | null };
