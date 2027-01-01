import { memo } from "react";
import { ART } from "@/lib/petArt";
import { petById } from "@/lib/pets";

const OUTLINE = "#0b0616";
const FIXED: Record<string, string> = { o: "#ffffff", x: "#12101f", m: "#3b0a2a" };
const EGG = ["#c4b5fd", "#ede9fe", "#7c3aed", "#22d3ee"];
const cache = new Map<string, { color: string; d: string }[]>();

/** One path per color, so a page full of pets stays light. */
function paths(id: string, colors: string[], hidden: boolean) {
  const key = `${id}|${hidden ? "hidden" : colors.join()}`;
  const hit = cache.get(key);
  if (hit) return hit;
  const rows = (ART[id] ?? "").split("/").map(r => (r.length === 8 ? r + [...r].reverse().join("") : r));
  const at = (x: number, y: number) => rows[y]?.[x] ?? ".";
  const fill: Record<string, string> = { "#": colors[0], "+": colors[1], "-": colors[2], "*": colors[3], ...FIXED };
  const by = new Map<string, string>();
  const top = 16 - rows.length; // everyone stands on the same floor
  for (let y = -1; y <= rows.length; y++) {
    for (let x = -1; x <= 16; x++) {
      const c = at(x, y);
      const color = c !== "." ? (hidden ? "#2b2b3d" : fill[c])
        : at(x - 1, y) !== "." || at(x + 1, y) !== "." || at(x, y - 1) !== "." || at(x, y + 1) !== "." ? (hidden ? "#3b3b52" : OUTLINE) : null;
      if (color) by.set(color, `${by.get(color) ?? ""}M${x + 1} ${y + top + 1}h1v1h-1z`);
    }
  }
  const out = [...by].map(([color, d]) => ({ color, d }));
  cache.set(key, out);
  return out;
}

/** `hidden` draws a plain shape, for pets you don't have yet. */
function PetSprite({ id, shiny = false, hidden = false, size = 64, className = "" }: { id: string; shiny?: boolean; hidden?: boolean; size?: number; className?: string }) {
  const p = petById(id);
  const colors = p ? (shiny ? p.shiny : p.colors) : EGG;
  return (
    <svg className={`pet-sprite ${className}`} width={size} height={size} viewBox="0 0 18 18" shapeRendering="crispEdges" aria-hidden>
      {paths(id, colors, hidden).map(x => <path key={x.color} fill={x.color} d={x.d} />)}
    </svg>
  );
}
export default memo(PetSprite);
