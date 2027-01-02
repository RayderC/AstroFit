"use client";

import Link from "next/link";
import { useState } from "react";
import { api } from "@/lib/client";
import { RARITIES, type Evolved, type OpenedEgg, type PetResult } from "@/lib/pets";
import PetSprite, { EggSprite } from "./PetSprite";

const TAPS = 3;

/** An egg you tap to crack. The server only says what's inside when it opens. "first" is the free one everybody starts with. */
export default function Egg({ rollId, onOpened }: { rollId: number | "first"; onOpened?: (o: OpenedEgg) => void }) {
  const [taps, setTaps] = useState(0);
  const [got, setGot] = useState<OpenedEgg | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");

  async function tap() {
    if (busy || got) return;
    setErr("");
    const n = taps + 1;
    setTaps(Math.min(n, TAPS));
    try { navigator.vibrate?.(n >= TAPS ? [40, 40, 120] : 25); } catch { /* ignore */ }
    if (n < TAPS) return;
    setBusy(true);
    try {
      const r = await api<OpenedEgg>("/api/pets", { body: rollId === "first" ? { action: "starter" } : { action: "open", rollId } });
      setGot(r);
      onOpened?.(r);
    } catch (e) { setErr((e as Error).message); setTaps(TAPS - 1); }
    finally { setBusy(false); }
  }

  if (got) {
    const r = RARITIES[got.rarity], p = got.look;
    return (
      <div className="egg-reveal" style={{ "--rarity": r.color } as React.CSSProperties} role="status"
        ref={el => el?.scrollIntoView({ block: "center", behavior: "smooth" })}>
        <div className="egg-glow"><PetSprite look={p} shiny={got.shiny} size={144} className="pet-pop" /></div>
        <div className="rarity-tag">{got.shiny ? `Shiny · ${r.label}` : r.label}</div>
        <div className="egg-name">{got.duplicate ? p.name : `You got ${got.shiny ? "a shiny " : ""}${p.name}!`}</div>
        <p className="egg-blurb">{got.duplicate ? `You already have this one, so it turned into ${got.points} points.${got.shiny ? " Yours has its shiny colors now!" : ""}` : p.blurb}</p>
      </div>
    );
  }
  return (
    <div className="egg-wrap">
      <button type="button" className={`egg-btn crack-${taps}`} key={taps} onClick={tap} disabled={busy} aria-label="Crack the egg"><EggSprite size={128} /></button>
      <p className="egg-hint">{taps === 0 ? "Tap the egg to crack it" : taps < TAPS ? "Keep tapping…" : "Hatching…"}</p>
      {err && <p className="form-error">{err}</p>}
    </div>
  );
}

function EvolvedCard({ e }: { e: Evolved }) {
  return (
    <div className="egg-reveal" style={{ "--rarity": RARITIES[e.rarity].color } as React.CSSProperties} role="status">
      <div className="egg-glow"><PetSprite look={e.look} shiny={e.shiny} size={144} className="pet-pop" /></div>
      <div className="rarity-tag">Level {e.level}</div>
      <div className="egg-name">{e.from} evolved into {e.look.name}!</div>
      <p className="egg-blurb">{e.look.blurb}</p>
    </div>
  );
}

/** The pet part of the finish screen. */
export function FinishPet({ result }: { result: PetResult }) {
  const evolved = result.evolved ? <div className="finish-pet"><EvolvedCard e={result.evolved} /></div>
    : result.choose ? <p className="finish-pet-none">{result.choose} is ready to evolve! <Link href="/pets">Choose what it becomes</Link></p> : null;
  if (result.state === "egg") return <>{evolved}{!result.opened && <div className="finish-pet"><div className="section-label">You found an egg!</div><Egg rollId={result.rollId} /></div>}</>;
  if (result.state === "empty") return evolved;
  return (
    <>
      {evolved}
      <p className="finish-pet-none">
        {result.state === "none" ? `No egg this time. Your chance was ${Math.round(result.chance * 100)}%.`
          : result.state === "used" ? "Your first workout today already had its chance at an egg."
          : "Too short for an egg. It takes 4 sets or 10 minutes of cardio."}
      </p>
    </>
  );
}
