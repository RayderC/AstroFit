"use client";

import { useEffect, useRef, useState } from "react";
import { useMe } from "@/app/components/MeContext";
import PetSprite from "./PetSprite";

type Mood = "set" | "record";
const EVENT = "astrofit-pet";
const CHEERS = ["Nice!", "One more!", "Strong!", "Easy.", "Let's go!", "Clean rep!", "Keep going!"];

export const petReact = (mood: Mood) => window.dispatchEvent(new CustomEvent<Mood>(EVENT, { detail: mood }));

/** Your pet in the corner during a workout. Taps go through it, so it never covers a button. */
export default function WorkoutPet({ lifted }: { lifted: boolean }) {
  const { me } = useMe();
  const [now, setNow] = useState<{ mood: Mood; text: string; n: number } | null>(null);
  const n = useRef(0);
  useEffect(() => {
    let t: ReturnType<typeof setTimeout>;
    const on = (e: Event) => {
      const mood = (e as CustomEvent<Mood>).detail;
      n.current++;
      setNow({ mood, text: mood === "record" ? "New record!" : CHEERS[Math.floor(Math.random() * CHEERS.length)], n: n.current });
      clearTimeout(t);
      t = setTimeout(() => setNow(null), mood === "record" ? 4000 : 1800);
    };
    window.addEventListener(EVENT, on);
    return () => { window.removeEventListener(EVENT, on); clearTimeout(t); };
  }, []);
  const b = me.pet?.buddy;
  if (!b) return null;
  return (
    <div className={`workout-pet ${lifted ? "lifted" : ""}`} aria-hidden>
      {now && <span className={`pet-bubble ${now.mood}`}>{now.text}</span>}
      <PetSprite key={now?.n ?? 0} look={b.look} shiny={b.shiny} size={52} live={!now} className={now ? `pet-${now.mood}` : ""} />
    </div>
  );
}
