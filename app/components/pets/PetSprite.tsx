import { memo } from "react";
import type { Look } from "@/lib/pets";

/** A pet's picture. `hidden` shows only its shape, for pets you don't have yet. `live`: let it move, if its level is animated. `lazy`: load it when it's scrolled to, for long lists. */
function PetSprite({ look, shiny = false, hidden = false, live = false, lazy = false, size = 64, className = "" }: { look: Look; shiny?: boolean; hidden?: boolean; live?: boolean; lazy?: boolean; size?: number; className?: string }) {
  const art = shiny && look.shiny ? look.shiny : look.art;
  const filter = hidden ? "brightness(0) invert(0.22)" : shiny && !look.shiny ? "hue-rotate(150deg) saturate(1.2)" : undefined;
  // eslint-disable-next-line @next/next/no-img-element
  return <img loading={lazy ? "lazy" : undefined} className={`pet-sprite ${art.pixel ? "pixel" : ""} ${live && look.motion ? `pet-${look.motion}` : ""} ${className}`} src={art.src} width={size} height={size} style={{ filter }} alt="" draggable={false} />;
}
export default memo(PetSprite);

// The egg's pixel art. Each row is mirrored. # main  + light  - dark  * accent  . empty
const EGG = ".......+/.....+++/....++##/...++###/..++#**#/..+##**#/.++#####/.+######/.+#**###/.##**##*/.#####**/.-#####*/..-#####/...-----";
const COLORS: Record<string, string> = { "#": "#c4b5fd", "+": "#ede9fe", "-": "#7c3aed", "*": "#22d3ee" };
const PATHS = (() => {
  const rows = EGG.split("/").map(r => r + [...r].reverse().join("")), by = new Map<string, string>();
  const at = (x: number, y: number) => rows[y]?.[x] ?? ".";
  for (let y = -1; y <= rows.length; y++) for (let x = -1; x <= 16; x++) {
    const edge = [at(x - 1, y), at(x + 1, y), at(x, y - 1), at(x, y + 1)].some(c => c !== ".");
    const color = COLORS[at(x, y)] ?? (edge ? "#0b0616" : null);
    if (color) by.set(color, `${by.get(color) ?? ""}M${x + 1} ${y + 17 - rows.length}h1v1h-1z`);
  }
  return [...by];
})();

export function EggSprite({ size }: { size: number }) {
  return <svg className="pet-sprite" width={size} height={size} viewBox="0 0 18 18" shapeRendering="crispEdges" aria-hidden>{PATHS.map(([c, d]) => <path key={c} fill={c} d={d} />)}</svg>;
}
