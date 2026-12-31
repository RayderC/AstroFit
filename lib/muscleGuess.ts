import { EXERCISE_SEED, type Muscle } from "./exerciseSeed";

// Muscles for exercises that arrive with only a name, such as ones created by a Strong import.
// An exercise with no muscles is left out of the balance check, the heatmap and the coach.

type Worked = { primary: Muscle[]; secondary: Muscle[] };

const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, "");
const w = (primary: Muscle[], secondary: Muscle[] = []): Worked => ({ primary, secondary });

/** Common names that aren't in the built-in library. Keys are normalised with norm(). */
const KNOWN: Record<string, Worked> = {
  calfpressonlegpress: w(["calves"]),
  calfpressonseatedlegpress: w(["calves"]),
  lowrow: w(["upper_back", "lats"], ["biceps", "rear_delts"]),
  highrow: w(["lats", "upper_back"], ["biceps", "rear_delts"]),
  hipabductor: w(["glutes"]),
  hipadductor: w(["adductors"]),
  shoulderpressplateloaded: w(["front_delts"], ["triceps", "side_delts"]),
  chestdipassisted: w(["chest"], ["triceps", "front_delts"]),
  isolateralchestpress: w(["chest"], ["triceps", "front_delts"]),
  seatedlegpress: w(["quads", "glutes"], ["adductors", "hamstrings"]),
  stepbacklunge: w(["quads", "glutes"], ["hamstrings"]),
  superman: w(["lower_back"], ["glutes"]),
  plankshouldertap: w(["abs"], ["obliques", "front_delts"]),
};

/** The muscles a name is known to work, or null. Only whole names match, so an unfamiliar one is never guessed wrong. */
export function musclesFor(name: string): Worked | null {
  const n = norm(name);
  if (Object.hasOwn(KNOWN, n)) return KNOWN[n];
  // The same exercise on other equipment, such as a Chest Fly logged as "other".
  const seed = EXERCISE_SEED.find(s => norm(s[0]) === n);
  return seed ? w(seed[2], seed[3]) : null;
}
