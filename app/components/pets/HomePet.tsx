"use client";

import Link from "next/link";
import { useState } from "react";
import Modal from "@/app/components/Modal";
import { useMe } from "@/app/components/MeContext";
import { api, useApi } from "@/lib/client";
import type { PetsDTO } from "@/lib/pets";
import Egg from "./Egg";
import PetSprite, { EggSprite } from "./PetSprite";

/** Your pet on the home page, and any egg that's waiting. */
export default function HomePet() {
  const { me, reloadMe } = useMe();
  const [rollId, setRollId] = useState<number | null>(null);
  const p = me.pet;
  if (!p) return null;
  const buddy = p.buddy;
  const close = () => { setRollId(null); reloadMe(); };

  async function openFirst() {
    const d = await api<PetsDTO>("/api/pets").catch(() => null);
    if (d?.eggs[0]) setRollId(d.eggs[0].id);
    else reloadMe();
  }

  if (!buddy && (p.count ? !p.eggs : !p.ready)) return null; // they chose to have no buddy, or there are no pets yet
  return (
    <div className="home-pet">
      {buddy && (
        <Link href="/pets" className="home-pet-buddy">
          <PetSprite look={buddy.look} shiny={buddy.shiny} size={72} live />
          <span><b>{buddy.nickname ?? buddy.look.name}</b><small>{buddy.next?.choose ? "Ready to evolve! Tap to choose" : buddy.next ? `${buddy.next.need - buddy.next.done} more ${buddy.next.need - buddy.next.done === 1 ? "workout" : "workouts"} until it evolves` : buddy.look.blurb}</small></span>
        </Link>
      )}
      {!buddy && !p.count && <Link href="/pets" className="home-pet-buddy"><EggSprite size={56} /><span><b>Open your first egg</b><small>Then earn more by working out</small></span></Link>}
      {p.eggs > 0 && p.count > 0 && <button className="btn-primary btn-sm" onClick={openFirst}>{p.eggs === 1 ? "Open your egg" : `Open an egg (${p.eggs})`}</button>}
      {rollId != null && (
        <Modal title="Your egg" onClose={close} footer={<button className="btn-secondary btn-full" onClick={close}>Close</button>}>
          <Egg rollId={rollId} />
        </Modal>
      )}
    </div>
  );
}
