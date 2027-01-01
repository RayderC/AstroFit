"use client";

import Link from "next/link";
import { useState } from "react";
import Modal from "@/app/components/Modal";
import { useMe } from "@/app/components/MeContext";
import { api, useApi } from "@/lib/client";
import { petById, type PetsDTO } from "@/lib/pets";
import Egg from "./Egg";
import PetSprite from "./PetSprite";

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

  if (!buddy && !p.eggs && p.count) return null; // they chose to have no buddy
  return (
    <div className="home-pet">
      {buddy && (
        <Link href="/pets" className="home-pet-buddy">
          <PetSprite id={buddy.species} shiny={buddy.shiny} size={72} className="pet-bob" />
          <span><b>{buddy.nickname ?? petById(buddy.species)!.name}</b><small>{petById(buddy.species)!.blurb}</small></span>
        </Link>
      )}
      {!buddy && !p.count && <Link href="/pets" className="home-pet-buddy"><PetSprite id="egg" size={56} /><span><b>Pick your first pet</b><small>Then earn eggs by working out</small></span></Link>}
      {p.eggs > 0 && <button className="btn-primary btn-sm" onClick={openFirst}>{p.eggs === 1 ? "Open your egg" : `Open an egg (${p.eggs})`}</button>}
      {rollId != null && (
        <Modal title="Your egg" onClose={close} footer={<button className="btn-secondary btn-full" onClick={close}>Close</button>}>
          <Egg rollId={rollId} />
        </Modal>
      )}
    </div>
  );
}
