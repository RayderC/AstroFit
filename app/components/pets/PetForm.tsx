"use client";

import { useRef, useState } from "react";
import Icon from "@/app/components/Icon";
import { BLURB_MAX, MAX_ART_BYTES, MAX_LEVELS, MOTIONS, PET_NAME_MAX, RARITIES, RARITY_ORDER, type Art, type Motion, type PetSet, type PetSpecies, type Rarity } from "@/lib/pets";
import PetSprite from "./PetSprite";
import PixelEditor from "./PixelEditor";

type Draft = { key: number; name: string; blurb: string; workouts: string; art: Art | null; shiny: Art | null; motion: Motion | null };
type Kind = "art" | "shiny";
let keys = 0;
const blank = (): Draft => ({ key: ++keys, name: "", blurb: "", workouts: "10", art: null, shiny: null, motion: null });

const readAs = (f: Blob) => new Promise<string>((ok, no) => { const r = new FileReader(); r.onload = () => ok(r.result as string); r.onerror = () => no(new Error("Couldn't read that file")); r.readAsDataURL(f); });

/** Small files are kept as they are, so a GIF still moves. Large ones are shrunk. */
async function fromFile(f: File): Promise<Art> {
  const url = await readAs(f), img = new Image();
  img.src = url;
  try { await img.decode(); } catch { throw new Error("That isn't a picture this browser can open"); }
  const side = Math.max(img.naturalWidth, img.naturalHeight);
  if (/^data:image\/(png|gif|webp|jpeg);/.test(url) && f.size <= MAX_ART_BYTES) return { src: url, pixel: side <= 128 };
  if (f.type === "image/gif") throw new Error(`That GIF is over ${MAX_ART_BYTES / 1024} KB. Make it smaller first`);
  for (const max of [512, 320, 200]) {
    const k = Math.min(1, max / side), c = document.createElement("canvas");
    c.width = Math.max(1, Math.round(img.naturalWidth * k)); c.height = Math.max(1, Math.round(img.naturalHeight * k));
    c.getContext("2d")!.drawImage(img, 0, 0, c.width, c.height);
    const src = c.toDataURL("image/png");
    if (src.length * 0.75 <= MAX_ART_BYTES) return { src, pixel: false };
  }
  throw new Error("That picture is too large");
}

/** Makes or changes one pet and all its levels. */
export default function PetForm({ sets, set, pet, onSave, onDelete, onClose }: {
  sets: PetSet[]; set: string; pet?: PetSpecies; onSave: (p: object) => Promise<void>; onDelete?: () => Promise<void>; onClose: () => void;
}) {
  const [inSet, setInSet] = useState(set);
  const [rarity, setRarity] = useState<Rarity>(pet?.rarity ?? "common");
  const [forms, setForms] = useState<Draft[]>(() => pet ? pet.forms.map(f => ({ key: ++keys, name: f.name, blurb: f.blurb, workouts: String(f.workouts || 10), art: f.art, shiny: f.shiny, motion: f.motion })) : [blank()]);
  const [draw, setDraw] = useState<{ i: number; kind: Kind } | null>(null);
  const [dirty, setDirty] = useState(false);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const file = useRef<HTMLInputElement>(null), target = useRef<{ i: number; kind: Kind }>({ i: 0, kind: "art" });

  const change = (i: number, p: Partial<Draft>) => { setDirty(true); setForms(fs => fs.map((f, j) => (j === i ? { ...f, ...p } : f))); };
  async function run(fn: () => Promise<void>) {
    setErr(""); setBusy(true);
    try { await fn(); onClose(); } catch (e) { setErr((e as Error).message); setBusy(false); }
  }
  function save() {
    const gap = forms.findIndex(f => !f.name.trim() || !f.art);
    if (gap >= 0) return setErr(`Level ${gap + 1} needs a ${forms[gap].name.trim() ? "picture" : "name"}`);
    run(() => onSave({ id: pet?.id, set: inSet, rarity, forms: forms.map(f => ({ name: f.name, blurb: f.blurb, workouts: Number(f.workouts), art: f.art, shiny: f.shiny, motion: f.motion })) }));
  }
  const leave = () => { if (!dirty || confirm("Leave without saving this pet?")) onClose(); };
  const remove = () => { if (confirm(`Delete ${pet!.forms[0].name}? Anyone who has it won't see it any more.`)) run(onDelete!); };
  async function upload(f: File) {
    const { i, kind } = target.current;
    setErr("");
    try { change(i, { [kind]: await fromFile(f) }); } catch (e) { setErr((e as Error).message); }
  }

  const picture = (f: Draft, i: number, kind: Kind) => (
    <div className="pet-pic">
      <div className="pet-pic-box">
        {f[kind] || f.art ? <PetSprite look={{ name: "", blurb: "", art: f.art ?? f.shiny!, shiny: f.shiny, motion: f.motion }} shiny={kind === "shiny"} size={96} live /> : <span>No picture</span>}
      </div>
      <b>{kind === "art" ? "Picture" : "Shiny"}</b>
      <div className="flex gap-2">
        <button type="button" className="btn-secondary btn-sm" onClick={() => setDraw({ i, kind })}>Draw</button>
        <button type="button" className="btn-secondary btn-sm" onClick={() => { target.current = { i, kind }; file.current?.click(); }}>Upload</button>
      </div>
      {kind === "shiny" && (f.shiny ? <button type="button" className="link-btn" onClick={() => change(i, { shiny: null })}>Use automatic colors</button> : <small>Automatic colors</small>)}
    </div>
  );

  return (
    <div className="page page-narrow">
      <div className="dash-header">
        <div><h1 className="dash-title">{pet ? pet.forms[0].name : "New pet"}</h1><p className="dash-subtitle">Eggs give level 1. The rest come from evolving.</p></div>
        <button className="btn-secondary btn-sm" onClick={leave}>Back</button>
      </div>
      <div className="card section form-stack">
        <div className="form-group"><label className="form-label" htmlFor="pet-set">Set</label>
          <select id="pet-set" className="form-select" value={inSet} onChange={e => { setDirty(true); setInSet(e.target.value); }}>{sets.map(s => <option key={s.id} value={s.id}>{s.name}</option>)}</select></div>
        <div className="form-group"><label className="form-label" htmlFor="pet-rarity">Rarity</label>
          <select id="pet-rarity" className="form-select" value={rarity} onChange={e => { setDirty(true); setRarity(e.target.value as Rarity); }}>{RARITY_ORDER.map(r => <option key={r} value={r}>{RARITIES[r].label} ({RARITIES[r].weight}% of eggs)</option>)}</select></div>
      </div>

      {forms.map((f, i) => (
        <div key={f.key} className="card section form-stack" data-level={i + 1}>
          <div className="row-top"><div className="card-title">Level {i + 1}</div>
            {forms.length > 1 && <button type="button" className="link-btn" onClick={() => { if (confirm(`Remove level ${i + 1}?`)) { setDirty(true); setForms(fs => fs.filter((_, j) => j !== i)); } }}>Remove</button>}</div>
          <div className="pet-pics">{picture(f, i, "art")}{picture(f, i, "shiny")}</div>
          <div className="pet-motion">
            <label className="check-row"><input id={`pet-anim-${i}`} type="checkbox" checked={!!f.motion} onChange={e => change(i, { motion: e.target.checked ? "bounce" : null })} /> Animate</label>
            {f.motion && <select className="form-select" aria-label="Animation" value={f.motion} onChange={e => change(i, { motion: e.target.value as Motion })}>{Object.entries(MOTIONS).map(([m, label]) => <option key={m} value={m}>{label}</option>)}</select>}
          </div>
          <div className="form-group"><label className="form-label" htmlFor={`pet-name-${i}`}>Name</label>
            <input id={`pet-name-${i}`} className="form-input" autoComplete="off" maxLength={PET_NAME_MAX} value={f.name} onChange={e => change(i, { name: e.target.value })} /></div>
          <div className="form-group"><label className="form-label" htmlFor={`pet-blurb-${i}`}>Description</label>
            <input id={`pet-blurb-${i}`} className="form-input" autoComplete="off" maxLength={BLURB_MAX} placeholder="Optional" value={f.blurb} onChange={e => change(i, { blurb: e.target.value })} /></div>
          {i < forms.length - 1 && (
            <div className="form-group"><label className="form-label" htmlFor={`pet-workouts-${i}`}>Workouts as a buddy to reach level {i + 2}</label>
              <input id={`pet-workouts-${i}`} className="form-input" type="number" inputMode="numeric" min={1} max={999} value={f.workouts} onChange={e => change(i, { workouts: e.target.value })} />
              <p className="form-hint">The first real workout each day counts.</p></div>
          )}
        </div>
      ))}
      {forms.length < MAX_LEVELS && <button className="btn-secondary btn-full section" onClick={() => { setDirty(true); setForms(fs => [...fs, blank()]); }}><Icon name="plus" size={14} /> Add level {forms.length + 1}</button>}

      {err && <p className="form-error" role="alert" style={{ marginBottom: 12 }}>{err}</p>}
      <div className="flex gap-2 section">
        <button className="btn-primary" style={{ flex: 1 }} disabled={busy} onClick={save}>Save pet</button>
        {onDelete && <button className="btn-danger" disabled={busy} onClick={remove}>Delete</button>}
      </div>

      <input ref={file} type="file" hidden aria-label="Picture" accept="image/png,image/gif,image/webp,image/jpeg" onChange={e => { const f = e.target.files?.[0]; e.target.value = ""; if (f) upload(f); }} />
      {draw && <PixelEditor title={`Draw level ${draw.i + 1}${draw.kind === "shiny" ? " shiny" : ""}`}
        start={forms[draw.i][draw.kind] ?? (draw.kind === "shiny" ? forms[draw.i].art : draw.i > 0 ? forms[draw.i - 1].art : null)}
        onSave={src => { change(draw.i, { [draw.kind]: { src, pixel: true } }); setDraw(null); }} onClose={() => setDraw(null)} />}
    </div>
  );
}
