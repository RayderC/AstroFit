// The pets you can hatch, and the odds. Shared by the server and the pages.

export type Rarity = "common" | "uncommon" | "rare" | "epic" | "legendary";
/** main, light, dark, accent */
type Colors = [string, string, string, string];
export type Species = { id: string; name: string; rarity: Rarity; colors: Colors; shiny: Colors; blurb: string };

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
export const STARTERS = ["nebkit", "flarelet", "tidelet"];
export const NICKNAME_MAX = 20;

const sp = (id: string, rarity: Rarity, colors: Colors, shiny: Colors, blurb: string): Species =>
  ({ id, name: id[0].toUpperCase() + id.slice(1), rarity, colors, shiny, blurb });

export const PETS: Species[] = [
  sp("blobbit", "common", ["#4ade80", "#bbf7d0", "#15803d", "#f472b6"], ["#f472b6", "#fbcfe8", "#9d174d", "#fde047"], "Does one squat a day. Calls it a program."),
  sp("moonmoth", "common", ["#a5b4fc", "#e0e7ff", "#4f46e5", "#fde047"], ["#fca5a5", "#fee2e2", "#b91c1c", "#67e8f9"], "Flies at the gym lights until closing time."),
  sp("dustpup", "common", ["#d6a36a", "#fde6c4", "#8a5a2b", "#22d3ee"], ["#94a3b8", "#e2e8f0", "#475569", "#f472b6"], "Chases comets. Has never caught one."),
  sp("pebblit", "common", ["#94a3b8", "#cbd5e1", "#475569", "#a855f7"], ["#fbbf24", "#fef3c7", "#b45309", "#ef4444"], "Already as solid as a rock, so it skips core day."),
  sp("cometfin", "common", ["#38bdf8", "#bae6fd", "#0369a1", "#fb923c"], ["#fb7185", "#fecdd3", "#be123c", "#a3e635"], "Swims laps around small moons."),
  sp("orbeetle", "common", ["#ef4444", "#fecaca", "#991b1b", "#fbbf24"], ["#14b8a6", "#99f6e4", "#115e59", "#f472b6"], "Lifts 50 times its weight and won't stop telling you."),
  sp("starchick", "common", ["#fde047", "#fef9c3", "#ca8a04", "#fb923c"], ["#7dd3fc", "#e0f2fe", "#0284c7", "#f472b6"], "Hatched halfway through a warm-up."),
  sp("driftjelly", "common", ["#f472b6", "#fbcfe8", "#be185d", "#a78bfa"], ["#5eead4", "#ccfbf1", "#0f766e", "#fde047"], "No bones, perfect stretching form."),
  sp("craterhog", "common", ["#fb923c", "#fed7aa", "#9a3412", "#78350f"], ["#818cf8", "#c7d2fe", "#3730a3", "#22d3ee"], "Made every dent on the moon by dropping its weights."),
  sp("sporeling", "common", ["#fde6c4", "#fff7ed", "#c8a27a", "#ef4444"], ["#e9d5ff", "#faf5ff", "#a78bfa", "#22d3ee"], "Grows best on rest days."),
  sp("zapbug", "common", ["#facc15", "#dbeafe", "#a16207", "#1f2937"], ["#4ade80", "#dcfce7", "#166534", "#7c3aed"], "Runs on static and pre-workout."),
  sp("slugstar", "common", ["#a3e635", "#ecfccb", "#4d7c0f", "#f472b6"], ["#fb923c", "#ffedd5", "#9a3412", "#22d3ee"], "Slow reps. The slowest reps."),
  sp("glowfrog", "common", ["#22c55e", "#dcfce7", "#166534", "#facc15"], ["#3b82f6", "#dbeafe", "#1e40af", "#f97316"], "Built for box jumps."),
  sp("tinbit", "common", ["#9ca3af", "#e5e7eb", "#4b5563", "#22d3ee"], ["#fbbf24", "#fef3c7", "#92400e", "#ef4444"], "Counts your reps. Always says one more."),
  sp("puffroid", "common", ["#c084fc", "#f3e8ff", "#7e22ce", "#fb7185"], ["#34d399", "#d1fae5", "#047857", "#fde047"], "Forgets to breathe out on heavy sets."),
  sp("cubelet", "common", ["#22d3ee", "#a5f3fc", "#0e7490", "#f472b6"], ["#f87171", "#fecaca", "#991b1b", "#fde047"], "Has six sides and every one is its good side."),

  sp("nebkit", "uncommon", ["#8b5cf6", "#ddd6fe", "#5b21b6", "#22d3ee"], ["#fb7185", "#ffe4e6", "#9f1239", "#fde047"], "Naps on the bench between your sets."),
  sp("flarelet", "uncommon", ["#fb923c", "#fef08a", "#c2410c", "#ef4444"], ["#60a5fa", "#e0f2fe", "#1d4ed8", "#a855f7"], "Your burning quads, but cute."),
  sp("tidelet", "uncommon", ["#38bdf8", "#e0f2fe", "#0369a1", "#67e8f9"], ["#a78bfa", "#ede9fe", "#5b21b6", "#f0abfc"], "Reminds you to drink water by being water."),
  sp("ringowl", "uncommon", ["#a16207", "#fde68a", "#713f12", "#fbbf24"], ["#64748b", "#e2e8f0", "#1e293b", "#22d3ee"], "Sees every rep you skip."),
  sp("satellama", "uncommon", ["#f5f5f4", "#ffffff", "#a8a29e", "#ec4899"], ["#a3a3a3", "#f5f5f5", "#404040", "#84cc16"], "Carries everyone's bags in one trip."),
  sp("voidbat", "uncommon", ["#6366f1", "#c7d2fe", "#312e81", "#f43f5e"], ["#e2e8f0", "#ffffff", "#64748b", "#22d3ee"], "Only trains upside down."),
  sp("prismite", "uncommon", ["#2dd4bf", "#ccfbf1", "#0f766e", "#e879f9"], ["#f9a8d4", "#fdf2f8", "#be185d", "#a3e635"], "Formed under pressure. Relates to leg day."),
  sp("quasnail", "uncommon", ["#f0abfc", "#fae8ff", "#a21caf", "#3b82f6"], ["#86efac", "#f0fdf4", "#15803d", "#f59e0b"], "Its shell spins 700 times a second. It doesn't."),
  sp("gravram", "uncommon", ["#e7e5e4", "#ffffff", "#57534e", "#d97706"], ["#1f2937", "#6b7280", "#030712", "#22d3ee"], "Headbutts personal records out of the way."),
  sp("lunabun", "uncommon", ["#e2e8f0", "#ffffff", "#94a3b8", "#f9a8d4"], ["#fde68a", "#fffbeb", "#d97706", "#a78bfa"], "One moon hop is a 6-foot box jump."),
  sp("eclipsquid", "uncommon", ["#f97316", "#fed7aa", "#9a3412", "#7c3aed"], ["#06b6d4", "#cffafe", "#155e75", "#facc15"], "Eight arms means eight arm days."),

  sp("novafox", "rare", ["#f97316", "#fff7ed", "#9a3412", "#fde047"], ["#ec4899", "#fdf2f8", "#9d174d", "#67e8f9"], "Leaves a trail of sparks on the treadmill."),
  sp("meteorex", "rare", ["#65a30d", "#d9f99d", "#3f6212", "#f97316"], ["#7c3aed", "#ddd6fe", "#4c1d95", "#22d3ee"], "Tiny arms. Never misses leg day. Can't do anything else."),
  sp("plasmanta", "rare", ["#3b82f6", "#bfdbfe", "#1e3a8a", "#22d3ee"], ["#f43f5e", "#fecdd3", "#881337", "#fde047"], "Glides between stars on lat strength alone."),
  sp("astrotusk", "rare", ["#7c8db5", "#cbd5e1", "#475a86", "#a855f7"], ["#f0abfc", "#fae8ff", "#a21caf", "#fbbf24"], "Remembers every weight you've ever lifted."),
  sp("pulsaraptor", "rare", ["#10b981", "#a7f3d0", "#065f46", "#e879f9"], ["#f59e0b", "#fef3c7", "#92400e", "#38bdf8"], "Sprint intervals, 65 million years running."),
  sp("magnetaur", "rare", ["#b45309", "#fcd34d", "#78350f", "#ef4444"], ["#475569", "#cbd5e1", "#1e293b", "#38bdf8"], "Plates fly onto the bar when it walks by."),
  sp("cryowolf", "rare", ["#7dd3fc", "#f0f9ff", "#0369a1", "#a5f3fc"], ["#334155", "#94a3b8", "#0f172a", "#f43f5e"], "Takes ice baths for fun, on Pluto."),

  sp("nebulion", "epic", ["#f59e0b", "#fef3c7", "#b45309", "#a855f7"], ["#f8fafc", "#ffffff", "#94a3b8", "#22d3ee"], "Its mane is a real nebula. It has a comb for it."),
  sp("hydrastar", "epic", ["#14b8a6", "#ccfbf1", "#115e59", "#f472b6"], ["#dc2626", "#fecaca", "#7f1d1d", "#fbbf24"], "Three heads, one spotter short."),
  sp("phoenova", "epic", ["#ef4444", "#fde047", "#b91c1c", "#fb923c"], ["#3b82f6", "#e0f2fe", "#1e40af", "#a78bfa"], "Comes back stronger after every failure set."),
  sp("colossteroid", "epic", ["#78716c", "#d6d3d1", "#44403c", "#22d3ee"], ["#1e1b4b", "#6366f1", "#0f0a2e", "#f97316"], "An asteroid that learned to deadlift itself."),

  sp("galaxadon", "legendary", ["#7c3aed", "#f0abfc", "#4c1d95", "#22d3ee"], ["#fbbf24", "#fffbeb", "#b45309", "#ef4444"], "Curls small planets. Re-racks them too."),
  sp("singularis", "legendary", ["#f97316", "#fef08a", "#9a3412", "#fbbf24"], ["#22d3ee", "#ecfeff", "#0e7490", "#a855f7"], "So heavy that light can't do a pull-up near it."),
];
const BY_ID = new Map(PETS.map(p => [p.id, p]));
export const petById = (id: string) => BY_ID.get(id);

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

/** How likely each rarity is once there's an egg. Adds up to 1. */
export function rarityOdds(luck: number): Record<Rarity, number> {
  const pull: Record<Rarity, number> = { common: 1 - 0.35 * luck, uncommon: 1, rare: 1 + luck, epic: 1 + 1.5 * luck, legendary: 1 + 2 * luck };
  const w = RARITY_ORDER.map(r => RARITIES[r].weight * pull[r]);
  const sum = w.reduce((a, b) => a + b, 0);
  return Object.fromEntries(RARITY_ORDER.map((r, i) => [r, w[i] / sum])) as Record<Rarity, number>;
}

/** `a` and `b` are random numbers from 0 to 1. */
export function pickSpecies(luck: number, a: number, b: number): Species {
  const o = rarityOdds(luck);
  let left = a;
  let rarity: Rarity = "common";
  for (const r of RARITY_ORDER) { rarity = r; left -= o[r]; if (left < 0) break; }
  const pool = PETS.filter(p => p.rarity === rarity);
  return pool[Math.min(pool.length - 1, Math.floor(b * pool.length))];
}

// ── What the API sends ──

export type PetDTO = { species: string; nickname: string | null; shiny: boolean; ownsShiny: boolean; gotAt: string };
/** What finishing a workout did. `small`: too short to count. `used`: today's chance was already taken. */
export type PetResult =
  | { state: "egg"; rollId: number; opened: boolean }
  | { state: "none"; chance: number }
  | { state: "small" } | { state: "used" };
export type OpenedEgg = { species: string; duplicate: boolean; points: number };
export type PetsDTO = {
  pets: PetDTO[]; points: number; boost: boolean; buddy: string | null;
  eggs: { id: number; day: string }[];
  others: { id: number; username: string; count: number }[];
};
