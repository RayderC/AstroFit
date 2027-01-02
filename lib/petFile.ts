// The pets an admin made. They live in one file, pictures included, so the file can be copied or shared as it is:
// pets/pets.json next to the database. It's read again whenever it changes on disk.
import { createHash, randomBytes } from "crypto";
import fs from "fs";
import path from "path";
import { bad, notFound } from "./api";
import { DB_PATH } from "./db";
import {
  BLURB_MAX, MAX_ART_BYTES, MAX_FORMS, MOTIONS, PET_NAME_MAX, RARITY_ORDER,
  type Art, type Motion, type PetForm, type PetLibrary, type PetSet, type PetSpecies, type Rarity,
} from "./pets";

export const PETS_DIR = path.join(path.dirname(DB_PATH), "pets");
export const PETS_FILE = path.join(PETS_DIR, "pets.json");
const KIND = "astrofit-pets", VERSION = 2; // 2 added `from`
const ART_URL = "/api/pets/art/";
const MAX_PETS = 2000, MAX_SETS = 100;

type Image = { type: string; data: Buffer };
type Loaded = { key: string; lib: PetLibrary; images: Map<string, Image>; error: string | null };
const g = globalThis as unknown as { __astrofitPets?: Loaded };
const nothing = (): Loaded => ({ key: "", lib: { sets: [], pets: [] }, images: new Map(), error: null });

// ── Checking ──

/** Told by its first bytes, so nothing but a picture is ever served as one. */
function imageType(b: Buffer): string | null {
  if (b.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return "image/png";
  if (/^GIF8[79]a/.test(b.toString("latin1", 0, 6))) return "image/gif";
  if (b.toString("latin1", 0, 4) === "RIFF" && b.toString("latin1", 8, 12) === "WEBP") return "image/webp";
  if (b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return "image/jpeg";
  return null;
}

const text = (v: unknown, max: number) => (typeof v === "string" ? [...v.replace(/[\p{C}\s]+/gu, " ").trim()].slice(0, max).join("") : "");
const idOf = (v: unknown) => (typeof v === "string" && /^[a-z0-9-]{1,40}$/.test(v) ? v : null);
const newId = () => randomBytes(6).toString("hex");

/** Takes a data: URL, or a link to a picture that's already in the file. Puts the picture in `images` and returns its link. */
function art(v: unknown, images: Map<string, Image>, what: string): Art {
  const { src, pixel } = (v ?? {}) as { src?: unknown; pixel?: unknown };
  if (typeof src !== "string") throw bad(`${what} needs a picture`);
  if (src.startsWith(ART_URL)) {
    const hash = src.slice(ART_URL.length), img = images.get(hash) ?? current().images.get(hash);
    if (!img) throw bad(`The picture for ${what} is gone. Add it again`);
    images.set(hash, img);
    return { src: ART_URL + hash, pixel: !!pixel };
  }
  const m = /^data:image\/[a-z+]+;base64,([A-Za-z0-9+/=]+)$/.exec(src);
  const data = m ? Buffer.from(m[1], "base64") : null, type = data && imageType(data);
  if (!data || !type) throw bad(`The picture for ${what} has to be a PNG, GIF, WebP or JPEG`);
  if (data.length > MAX_ART_BYTES) throw bad(`The picture for ${what} is over ${MAX_ART_BYTES / 1024} KB`);
  const hash = createHash("sha256").update(data).digest("hex").slice(0, 32);
  images.set(hash, { type, data });
  return { src: ART_URL + hash, pixel: !!pixel };
}

function cleanPet(v: any, sets: PetSet[], images: Map<string, Image>): PetSpecies {
  const forms = Array.isArray(v?.forms) ? v.forms : [];
  const title = text(forms[0]?.name, PET_NAME_MAX) || "A pet";
  if (!forms.length || forms.length > MAX_FORMS) throw bad(`${title} needs 1 to ${MAX_FORMS} forms`);
  if (!sets.some(s => s.id === v.set)) throw bad(`${title} isn't in a set`);
  if (!RARITY_ORDER.includes(v.rarity)) throw bad(`${title} needs a rarity`);
  // Without `from` it evolves from the one before it.
  const from: (number | null)[] = forms.map((f: any, i: number) => (i ? f?.from ?? i - 1 : null));
  from.forEach((x, i) => { if (i && !(Number.isInteger(x) && x! >= 0 && x! < i)) throw bad(`Form ${i + 1} of ${title} has to evolve from one before it`); });
  return {
    id: idOf(v.id) ?? newId(), set: v.set, rarity: v.rarity as Rarity,
    forms: forms.map((f: any, i: number): PetForm => {
      const name = text(f?.name, PET_NAME_MAX);
      if (!name) throw bad(`Form ${i + 1} of ${title} needs a name`);
      const evolves = from.includes(i), workouts = evolves ? Number(f.workouts) : 0;
      if (evolves && !(Number.isInteger(workouts) && workouts >= 1 && workouts <= 999)) throw bad(`${name} needs 1 to 999 workouts to evolve`);
      return { name, blurb: text(f.blurb, BLURB_MAX), art: art(f.art, images, name), shiny: f.shiny ? art(f.shiny, images, `shiny ${name}`) : null, motion: Object.hasOwn(MOTIONS, String(f.motion)) ? f.motion as Motion : null, from: from[i], workouts };
    }),
  };
}

/** Everything in a pet file, checked. Throws a message that says what's wrong. */
function parse(raw: any): Omit<Loaded, "key" | "error"> {
  if (raw?.app !== KIND || !Array.isArray(raw.sets) || !Array.isArray(raw.pets)) throw bad("That isn't an AstroFit pet file");
  if (raw.version > VERSION) throw bad("That pet file is from a newer AstroFit. Update this one first");
  if (raw.sets.length > MAX_SETS || raw.pets.length > MAX_PETS) throw bad("That pet file has too much in it");
  const images = new Map<string, Image>();
  const sets = raw.sets.map((s: any): PetSet => {
    const id = idOf(s?.id), name = text(s?.name, PET_NAME_MAX);
    if (!id || !name) throw bad("A set in that pet file has no id or name");
    return { id, name, on: s.on !== false };
  });
  const pets = raw.pets.map((x: any) => { if (!idOf(x?.id)) throw bad("A pet in that file has no id"); return cleanPet(x, sets, images); });
  for (const list of [sets, pets]) if (new Set(list.map((x: { id: string }) => x.id)).size !== list.length) throw bad("That pet file uses the same id twice");
  return { lib: { sets, pets }, images };
}

// ── Reading and writing ──

/** A file that can't be read leaves the last good pets in place, and blocks saving so it isn't overwritten. */
function current(): Loaded {
  let key = "";
  try { const s = fs.statSync(PETS_FILE); key = `${s.mtimeMs}:${s.size}:${s.ino}`; } catch { /* not made yet */ }
  const had = g.__astrofitPets;
  if (had && had.key === key) return had;
  if (!key) return (g.__astrofitPets = nothing());
  // While it's being checked, links in it can only point at pictures in the same file.
  const before = had ?? nothing();
  g.__astrofitPets = { ...nothing(), key };
  try { g.__astrofitPets = { key, ...parse(JSON.parse(fs.readFileSync(PETS_FILE, "utf8"))), error: null }; }
  catch (e) {
    console.error("[pets] can't read", PETS_FILE, e);
    g.__astrofitPets = { ...before, key, error: e instanceof SyntaxError ? "It isn't valid JSON" : (e as Error).message };
  }
  return g.__astrofitPets;
}

export const library = () => current().lib;
export const petById = (id: string | null | undefined) => library().pets.find(p => p.id === id);
export const petImage = (hash: string) => current().images.get(hash);
export const editorState = () => ({ ...library(), file: PETS_FILE, error: current().error });

/** The file with its pictures inside. */
function toFile({ lib, images }: { lib: PetLibrary; images: Map<string, Image> }) {
  const pic = (a: Art | null) => {
    if (!a) return null;
    const i = images.get(a.src.slice(ART_URL.length))!;
    return { src: `data:${i.type};base64,${i.data.toString("base64")}`, pixel: a.pixel };
  };
  const pets = lib.pets.map(p => ({ ...p, forms: p.forms.map(f => ({ ...f, art: pic(f.art), shiny: pic(f.shiny) })) }));
  return JSON.stringify({ app: KIND, version: VERSION, sets: lib.sets, pets }, null, 2);
}

function save(lib: PetLibrary, images: Map<string, Image>) {
  const now = current();
  if (now.error) throw bad(`The pet file can't be read, so nothing was saved over it. ${now.error}`);
  const body = toFile({ lib, images });
  fs.mkdirSync(PETS_DIR, { recursive: true });
  // Written next to it and swapped in, so a crash never leaves half a file.
  fs.writeFileSync(`${PETS_FILE}.tmp`, body);
  fs.renameSync(`${PETS_FILE}.tmp`, PETS_FILE);
  g.__astrofitPets = undefined;
  current();
}

/** Makes the file with one empty set, so there's something to find and to add to. */
export function startFile() {
  if (!fs.existsSync(PETS_FILE)) save({ sets: [{ id: newId(), name: "My pets", on: true }], pets: [] }, new Map());
}

export const petFileText = () => toFile(current());

const put = <T extends { id: string }>(list: T[], x: T) => (list.some(y => y.id === x.id) ? list.map(y => (y.id === x.id ? x : y)) : [...list, x]);

export function savePet(v: unknown) {
  const { lib } = current(), images = new Map(current().images);
  const pet = cleanPet(v, lib.sets, images);
  if (!lib.pets.some(p => p.id === pet.id) && lib.pets.length >= MAX_PETS) throw bad(`${MAX_PETS} pets is the most`);
  save({ ...lib, pets: put(lib.pets, pet) }, images);
  return pet.id;
}

export function deletePet(id: unknown) {
  const { lib, images } = current();
  if (!lib.pets.some(p => p.id === id)) throw notFound("Pet not found");
  save({ ...lib, pets: lib.pets.filter(p => p.id !== id) }, images);
}

export function saveSet(v: any) {
  const { lib, images } = current();
  const had = lib.sets.find(s => s.id === v?.id);
  if (v?.id != null && !had) throw notFound("Set not found");
  if (!had && lib.sets.length >= MAX_SETS) throw bad(`${MAX_SETS} sets is the most`);
  const name = v?.name === undefined && had ? had.name : text(v?.name, PET_NAME_MAX);
  if (!name) throw bad("The set needs a name");
  const set = { id: had?.id ?? newId(), name, on: typeof v.on === "boolean" ? v.on : had?.on ?? true };
  save({ ...lib, sets: put(lib.sets, set) }, images);
}

export function deleteSet(id: unknown) {
  const { lib, images } = current();
  if (!lib.sets.some(s => s.id === id)) throw notFound("Set not found");
  if (lib.pets.some(p => p.set === id)) throw bad("Move or delete the pets in that set first");
  save({ ...lib, sets: lib.sets.filter(s => s.id !== id) }, images);
}

/** Adds someone's pet file to this one. A pet that's already here is replaced by the file's version. */
export function importPets(raw: unknown) {
  const now = current(), add = parse(raw);
  let sets = now.lib.sets, pets = now.lib.pets, added = 0;
  for (const s of add.lib.sets) sets = put(sets, { ...s, on: sets.find(x => x.id === s.id)?.on ?? s.on });
  for (const p of add.lib.pets) { if (!pets.some(x => x.id === p.id)) added++; pets = put(pets, p); }
  if (sets.length > MAX_SETS || pets.length > MAX_PETS) throw bad("That's too many pets in one file");
  if (!now.error && fs.existsSync(PETS_FILE)) fs.copyFileSync(PETS_FILE, path.join(PETS_DIR, "pets-before-import.json"));
  save({ sets, pets }, new Map([...now.images, ...add.images]));
  return { added, updated: add.lib.pets.length - added };
}
