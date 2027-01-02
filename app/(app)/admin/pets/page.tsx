"use client";

import Link from "next/link";
import { useRef, useState } from "react";
import Icon from "@/app/components/Icon";
import { useMe } from "@/app/components/MeContext";
import PetForm from "@/app/components/pets/PetForm";
import PetSprite from "@/app/components/pets/PetSprite";
import { api, useApi } from "@/lib/client";
import { hatchable, PET_NAME_MAX, RARITIES, type PetEditorDTO, type PetSpecies } from "@/lib/pets";

const URL = "/api/admin/pets/library";

export default function PetEditorPage() {
  const { me, reloadMe } = useMe();
  const { data, error, reload, setData } = useApi<PetEditorDTO>(me.isAdmin ? URL : null);
  const [edit, setEdit] = useState<{ set: string; pet?: PetSpecies } | null>(null);
  const [setName, setSetName] = useState("");
  const [msg, setMsg] = useState<{ text: string; error?: boolean } | null>(null);
  const file = useRef<HTMLInputElement>(null);

  if (!me.isAdmin) return <div className="empty-state"><div className="empty-state-title">Admins only</div></div>;
  if (!data) return <div className="loading">{error ?? "Loading…"}</div>;

  async function post(body: object) { setData(await api<PetEditorDTO>(URL, { body })); reloadMe(); }
  async function act(body: object) {
    setMsg(null);
    try { await post(body); return true; } catch (e) { setMsg({ text: (e as Error).message, error: true }); return false; }
  }
  async function importFile(f: File) {
    setMsg(null);
    try {
      let body: unknown;
      try { body = JSON.parse(await f.text()); } catch { throw new Error("That isn't a pet file"); }
      const r = await api<{ added: number; updated: number }>("/api/admin/pets/file", { body });
      await reload(); reloadMe();
      setMsg({ text: `Added ${r.added} and updated ${r.updated}.` });
    } catch (e) { setMsg({ text: (e as Error).message, error: true }); }
  }

  if (edit) return <PetForm sets={data.sets} set={edit.set} pet={edit.pet} onSave={pet => post({ action: "savePet", pet })} onDelete={edit.pet ? () => post({ action: "deletePet", id: edit.pet!.id }) : undefined} onClose={() => setEdit(null)} />;

  return (
    <div className="page">
      <div className="dash-header">
        <div><h1 className="dash-title">Pet editor</h1><p className="dash-subtitle">{data.pets.length} {data.pets.length === 1 ? "pet" : "pets"} · {hatchable(data).length} can hatch</p></div>
        <Link href="/admin" className="btn-secondary btn-sm">Back to Admin</Link>
      </div>
      {data.error && <p className="form-error" style={{ marginBottom: 12 }}>The pet file can&apos;t be read, so nothing can be saved until it&apos;s fixed. {data.error}</p>}
      {msg && <p className={msg.error ? "form-error" : "form-hint"} role="status" style={{ marginBottom: 12 }}>{msg.text}</p>}

      {data.sets.map(s => {
        const pets = data.pets.filter(p => p.set === s.id);
        return (
          <div key={s.id} className="card section" data-set={s.name}>
            <div className="settings-row">
              <input key={s.name} className="form-input" aria-label="Set name" maxLength={PET_NAME_MAX} defaultValue={s.name}
                onBlur={e => { const name = e.target.value.trim(); if (!name) e.target.value = s.name; else if (name !== s.name) act({ action: "saveSet", set: { id: s.id, name } }); }} />
              <div className="seg" title="Off: these pets can't hatch or be bought">{[true, false].map(v => <button key={String(v)} className={s.on === v ? "on" : ""} onClick={() => act({ action: "saveSet", set: { id: s.id, on: v } })}>{v ? "On" : "Off"}</button>)}</div>
            </div>
            <div className="pet-grid" style={{ marginTop: 12 }}>
              {pets.map(p => (
                <button key={p.id} className="pet-tile" style={{ "--rarity": RARITIES[p.rarity].color } as React.CSSProperties} onClick={() => setEdit({ set: s.id, pet: p })}>
                  <PetSprite look={p.forms[0]} lazy size={64} /><b>{p.forms[0].name}</b>
                  <small>{p.forms.length === 1 ? "1 form" : `${p.forms.length} forms`}</small>
                </button>
              ))}
              <button className="pet-tile missing pet-add" onClick={() => setEdit({ set: s.id })}><Icon name="plus" size={26} /><b>New pet</b></button>
            </div>
            {!pets.length && data.sets.length > 1 && <button className="link-btn" style={{ marginTop: 10 }} onClick={() => act({ action: "deleteSet", id: s.id })}>Delete this set</button>}
          </div>
        );
      })}

      <form className="flex gap-2 section" onSubmit={async e => { e.preventDefault(); if (await act({ action: "saveSet", set: { name: setName } })) setSetName(""); }}>
        <input className="form-input" id="new-set" placeholder="New set, like Generation 2" aria-label="New set" maxLength={PET_NAME_MAX} value={setName} onChange={e => setSetName(e.target.value)} />
        <button className="btn-secondary" disabled={!setName.trim()}>Add set</button>
      </form>

      <div className="card section">
        <div className="card-title" style={{ marginBottom: 6 }}>Pet file</div>
        <p className="settings-hint">All your pets and their pictures are in one file you can share. Adding someone&apos;s file puts their pets next to yours. If one is already here, the file&apos;s version replaces it.</p>
        <p className="settings-hint">On the server it&apos;s at <code style={{ overflowWrap: "anywhere" }}>{data.file}</code></p>
        <div className="flex gap-2" style={{ flexWrap: "wrap", marginTop: 10 }}>
          <a className="btn-primary btn-sm" href="/api/admin/pets/file"><Icon name="download" size={14} /> Download</a>
          <button className="btn-secondary btn-sm" onClick={() => file.current?.click()}><Icon name="upload" size={14} /> Add from a file</button>
          <input ref={file} type="file" hidden aria-label="Pet file" accept=".json,application/json" onChange={e => { const f = e.target.files?.[0]; e.target.value = ""; if (f) importFile(f); }} />
        </div>
      </div>
    </div>
  );
}
