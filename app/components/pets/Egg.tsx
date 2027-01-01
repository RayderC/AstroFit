"use client";

import { useState } from "react";
import { api } from "@/lib/client";
import { petById, RARITIES, type OpenedEgg, type PetResult } from "@/lib/pets";
import PetSprite from "./PetSprite";

const TAPS = 3;

/** An egg you tap to crack. The server only says what's inside when it opens. */
export default function Egg({ rollId, onOpened }: { rollId: number; onOpened?: (o: OpenedEgg) => void }) {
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
      const r = await api<OpenedEgg>("/api/pets", { body: { action: "open", rollId } });
      setGot(r);
      onOpened?.(r);
    } catch (e) { setErr((e as Error).message); setTaps(TAPS - 1); }
    finally { setBusy(false); }
  }

  const p = got && petById(got.species);
  if (p) {
    const r = RARITIES[p.rarity];
    return (
      <div className="egg-reveal" style={{ "--rarity": r.color } as React.CSSProperties} role="status"
        ref={el => el?.scrollIntoView({ block: "center", behavior: "smooth" })}>
        <div className="egg-glow"><PetSprite id={p.id} size={144} className="pet-pop" /></div>
        <div className="rarity-tag">{r.label}</div>
        <div className="egg-name">{got.duplicate ? p.name : `You got ${p.name}!`}</div>
        <p className="egg-blurb">{got.duplicate ? `You already have this one, so it turned into ${got.points} points.` : p.blurb}</p>
      </div>
    );
  }
  return (
    <div className="egg-wrap">
      <button type="button" className={`egg-btn crack-${taps}`} key={taps} onClick={tap} disabled={busy} aria-label="Crack the egg"><PetSprite id="egg" size={128} /></button>
      <p className="egg-hint">{taps === 0 ? "Tap the egg to crack it" : taps < TAPS ? "Keep tapping…" : "Hatching…"}</p>
      {err && <p className="form-error">{err}</p>}
    </div>
  );
}

/** The pet part of the finish screen. */
export function FinishPet({ result }: { result: PetResult }) {
  if (result.state === "egg") return result.opened ? null : <div className="finish-pet"><div className="section-label">You found an egg!</div><Egg rollId={result.rollId} /></div>;
  return (
    <p className="finish-pet-none">
      {result.state === "none" ? `No egg this time. Your chance was ${Math.round(result.chance * 100)}%.`
        : result.state === "used" ? "Your first workout today already had its chance at an egg."
        : "Too short for an egg. It takes 4 sets or 10 minutes of cardio."}
    </p>
  );
}
