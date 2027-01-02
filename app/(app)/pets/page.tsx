"use client";

import Link from "next/link";
import { useState } from "react";
import Modal from "@/app/components/Modal";
import Egg from "@/app/components/pets/Egg";
import PetSprite, { EggSprite } from "@/app/components/pets/PetSprite";
import { useMe } from "@/app/components/MeContext";
import { api, fmtDate, useApi } from "@/lib/client";
import { BOOST_COST, formPath, hatchable, NICKNAME_MAX, RARITIES, RARITY_ORDER, rarityOdds, SHINY_CHANCE, type PetDTO, type PetLibrary, type PetsDTO, type PetSpecies, type Rarity } from "@/lib/pets";

const rarityStyle = (r: Rarity) => ({ "--rarity": RARITIES[r].color }) as React.CSSProperties;

export default function PetsPage() {
  const { me, reloadMe } = useMe();
  const { data, error, reload } = useApi<PetsDTO>(me.pet ? "/api/pets" : null);
  const [pick, setPick] = useState<PetSpecies | null>(null);
  const [egg, setEgg] = useState<number | "first" | null>(null);
  const [who, setWho] = useState<number | null>(null);
  const [err, setErr] = useState("");

  if (!me.pet) return <div className="empty-state"><div className="empty-state-title">Pets are off</div><div className="empty-state-desc">{me.petsAllowed ? "Turn them on in Settings." : "An admin turned them off for this site."}</div></div>;
  if (!data) return <div className="loading">{error ?? "Loading…"}</div>;

  async function act(body: object) {
    setErr("");
    try { await api("/api/pets", { body }); await reload(); reloadMe(); return true; }
    catch (e) { setErr((e as Error).message); return false; }
  }
  const pool = hatchable(data.library), share = rarityOdds(0, pool.map(s => s.rarity));
  const mine = new Map(data.pets.map(p => [p.species, p]));
  const closeEgg = () => { setEgg(null); reload(); reloadMe(); };

  return (
    <div className="page">
      <div className="dash-header">
        <div><h1 className="dash-title">Pets</h1><p className="dash-subtitle">{data.pets.length} of {shown(data.library, mine).length} · {data.points} points</p></div>
        {me.isAdmin && <Link className="btn-secondary btn-sm" href="/admin/pets">Edit pets</Link>}
      </div>
      {err && !pick && <p className="form-error" style={{ marginBottom: 12 }}>{err}</p>}

      {data.others.length > 0 && (
        <div className="chip-scroll" style={{ marginBottom: 16 }}>
          <button className={`filter-chip ${who === null ? "active" : ""}`} onClick={() => setWho(null)}>Yours</button>
          {data.others.map(o => <button key={o.id} className={`filter-chip ${who === o.id ? "active" : ""}`} onClick={() => setWho(o.id)}>{o.username} ({o.count})</button>)}
        </div>
      )}

      {who !== null ? <Others key={who} id={who} library={data.library} /> : !pool.length && !data.pets.length ? (
        <div className="empty-state">
          <div className="empty-state-title">No pets yet</div>
          <div className="empty-state-desc">{me.isAdmin ? "Make the first one in the pet editor, then everyone gets an egg." : "An admin has to make some first."}</div>
        </div>
      ) : <>
        {!data.pets.length && pool.length > 0 && (
          <div className="card section home-pet">
            <span className="home-pet-buddy"><EggSprite size={56} /><span><b>Your first egg</b><small>It could be any pet</small></span></span>
            <button className="btn-primary btn-sm" onClick={() => setEgg("first")}>Open</button>
          </div>
        )}

        {data.pets.length > 0 && data.eggs.length > 0 && pool.length > 0 && (
          <div className="card section home-pet">
            <span className="home-pet-buddy"><EggSprite size={56} /><span><b>{data.eggs.length === 1 ? "An egg is waiting" : `${data.eggs.length} eggs are waiting`}</b><small>From {fmtDate(data.eggs[0].day)}</small></span></span>
            <button className="btn-primary btn-sm" onClick={() => setEgg(data.eggs[0].id)}>Open</button>
          </div>
        )}

        {data.pets.filter(p => p.next?.choose).map(p => (
          <div key={p.species} className="card section home-pet">
            <span className="home-pet-buddy"><PetSprite look={p.look} shiny={p.shiny} size={56} /><span><b>{p.nickname ?? p.look.name} is ready to evolve</b><small>It can become {p.next!.choose!.length} different things</small></span></span>
            <button className="btn-primary btn-sm" onClick={() => { setErr(""); setPick(data.library.pets.find(s => s.id === p.species) ?? null); }}>Choose</button>
          </div>
        ))}

        <div className="card section">
          <div className="settings-row">
            <div><div className="settings-label">Better odds next workout</div><div className="settings-hint">15% more chance of an egg, and rarer pets are likelier</div></div>
            <button className="btn-secondary btn-sm" disabled={data.boost || data.points < BOOST_COST} onClick={() => act({ action: "boost" })}>{data.boost ? "Ready" : `${BOOST_COST} points`}</button>
          </div>
          <details className="pet-how">
            <summary>How it works</summary>
            <p>Your first workout each day has a chance at an egg if it&apos;s at least 4 sets or 10 minutes of cardio. A normal lifting day is 50%. Lifting more than your own usual for that kind of day, and every exercise with a new record, raises it up to 85% and makes rare pets likelier. Cardio is 30% to 55%.</p>
            <p>Eggs always give a pet&apos;s first form, and 1 in {Math.round(1 / SHINY_CHANCE)} is shiny. Each day&apos;s workout with it as your buddy brings it closer to the next one. If it can become more than one thing, you choose.</p>
            <p>A pet you already have turns into points. Points buy a pet you&apos;re missing, shiny colors, or better odds.</p>
            <p>In a normal egg: {RARITY_ORDER.filter(r => share[r]).map(r => `${RARITIES[r].label.toLowerCase()} ${Math.round(share[r] * 1000) / 10}%`).join(", ")}.</p>
          </details>
        </div>

        <PetGrid library={data.library} have={mine} buddy={data.buddy} onPick={s => { setErr(""); setPick(s); }} />
      </>}

      {egg !== null && <Modal title="Your egg" onClose={closeEgg} footer={<button className="btn-secondary btn-full" onClick={closeEgg}>Close</button>}><Egg rollId={egg} /></Modal>}
      {pick && <PetModal key={pick.id} s={pick} pet={mine.get(pick.id)} canBuy={pool.some(s => s.id === pick.id)} points={data.points} buddy={data.buddy === pick.id} err={err} act={act} onClose={() => setPick(null)} />}
    </div>
  );
}

/** Sets that are on, and any pet someone already has. */
const shown = (l: PetLibrary, have: Map<string, PetDTO>) => { const on = new Set(hatchable(l)); return l.pets.filter(s => on.has(s) || have.has(s.id)); };

function PetGrid({ library, have, buddy, onPick }: { library: PetLibrary; have: Map<string, PetDTO>; buddy?: string | null; onPick?: (s: PetSpecies) => void }) {
  const list = shown(library, have);
  const sets = library.sets.map(set => ({ set, all: list.filter(s => s.set === set.id).sort((a, b) => RARITY_ORDER.indexOf(a.rarity) - RARITY_ORDER.indexOf(b.rarity)) })).filter(x => x.all.length);
  return <>{sets.map(({ set, all }, i) => {
    const got = all.filter(s => have.has(s.id)).length;
    // The first set and any with a pet in it start open. A closed one doesn't load its pictures.
    return (
      <details key={set.id} className="section pet-set-list" open={i === 0 || got > 0}>
        <summary className="section-label">{set.name} · {got}/{all.length}</summary>
        <div className="pet-grid">
          {all.map(s => {
            const p = have.get(s.id);
            return (
              <button key={s.id} className={`pet-tile ${p ? "" : "missing"}`} style={rarityStyle(s.rarity)} onClick={() => onPick?.(s)} disabled={!onPick}>
                <PetSprite look={p?.look ?? s.forms[0]} shiny={p?.shiny} hidden={!p} live={!!p} lazy size={64} />
                <b>{p ? p.nickname ?? p.look.name : "???"}</b>
                {buddy === s.id && <span className="pet-flag">Buddy</span>}
                {p && s.forms.length > 1 && <span className="pet-flag level">Lv {p.level}</span>}
              </button>
            );
          })}
        </div>
      </details>
    );
  })}</>;
}

function Others({ id, library }: { id: number; library: PetLibrary }) {
  const { data, error } = useApi<{ username: string; pets: PetDTO[] }>(`/api/pets/${id}`);
  if (!data) return <div className="loading">{error ?? "Loading…"}</div>;
  return <PetGrid library={library} have={new Map(data.pets.map(p => [p.species, p]))} />;
}

function PetModal({ s, pet, canBuy, points, buddy, err, act, onClose }: {
  s: PetSpecies; pet?: PetDTO; canBuy: boolean; points: number; buddy: boolean; err: string; act: (b: object) => Promise<boolean>; onClose: () => void;
}) {
  const [name, setName] = useState(pet?.nickname ?? "");
  const [busy, setBusy] = useState(false);
  const r = RARITIES[s.rarity];
  const been = pet ? formPath(s.forms, pet.form) : [], choose = pet?.next?.choose;
  const run = async (b: object) => { setBusy(true); try { await act({ species: s.id, ...b }); } finally { setBusy(false); } };
  const price = (cost: number) => (points >= cost ? `${cost} points` : `${cost} points (you have ${points})`);
  return (
    <Modal title={pet ? pet.nickname ?? pet.look.name : "???"} onClose={onClose}>
      <div className="egg-reveal" style={rarityStyle(s.rarity)}>
        <div className="egg-glow"><PetSprite look={pet?.look ?? s.forms[0]} shiny={pet?.shiny} hidden={!pet} size={128} live={!!pet} /></div>
        <div className="rarity-tag">{r.label}</div>
        {pet && <div className="egg-name">{pet.look.name}</div>}
        <p className="egg-blurb">{pet ? pet.look.blurb : "You haven't found this one yet."}</p>
        {pet && s.forms.length > 1 && !choose && (
          <div className="pet-forms">
            {s.forms.map((f, i) => <span key={i} className={i === pet.form ? "on" : ""}><PetSprite look={f} shiny={pet.shiny} hidden={!been.includes(i)} size={44} /><small>Lv {formPath(s.forms, i).length}</small></span>)}
          </div>
        )}
        {pet && choose && <>
          <p className="egg-blurb">It&apos;s ready to evolve. Pick what it becomes. This can&apos;t be undone.</p>
          <div className="pet-forms">{choose.map(i => (
            <button key={i} type="button" disabled={busy} onClick={() => { if (confirm(`Evolve ${pet.nickname ?? pet.look.name} into ${s.forms[i].name}?`)) run({ action: "evolve", to: i }); }}>
              <PetSprite look={s.forms[i]} shiny={pet.shiny} size={56} /><small>{s.forms[i].name}</small>
            </button>))}</div>
        </>}
        {pet?.next && !choose && <p className="egg-blurb">{pet.next.done} of {pet.next.need} workouts as your buddy until it evolves</p>}
      </div>
      {err && <p className="form-error">{err}</p>}
      {!pet ? canBuy && (
        <button className="btn-primary btn-full" disabled={busy || points < r.cost} onClick={() => run({ action: "buy" })}>Get it for {price(r.cost)}</button>
      ) : (
        <div className="form-stack">
          <form className="flex gap-2" onSubmit={e => { e.preventDefault(); run({ action: "name", nickname: name }); }}>
            <input className="form-input" placeholder="Nickname" aria-label="Nickname" maxLength={NICKNAME_MAX} value={name} onChange={e => setName(e.target.value)} />
            <button className="btn-secondary" disabled={busy || name.trim() === (pet.nickname ?? "")}>Save</button>
          </form>
          {pet.ownsShiny
            ? <div className="settings-row"><div className="settings-label">Shiny colors</div><div className="seg">{[true, false].map(v => <button key={String(v)} className={pet.shiny === v ? "on" : ""} onClick={() => run({ action: "showShiny", on: v })}>{v ? "On" : "Off"}</button>)}</div></div>
            : <button className="btn-secondary btn-full shiny-buy" disabled={busy || points < r.shiny} onClick={() => run({ action: "shiny" })}><PetSprite look={pet.look} shiny size={28} /> Shiny colors for {price(r.shiny)}</button>}
          <button className={`${buddy ? "btn-ghost" : "btn-primary"} btn-full`} disabled={busy} onClick={() => run({ action: "buddy", species: buddy ? null : s.id })}>{buddy ? "Stop showing as your buddy" : "Make it your buddy"}</button>
          <p className="form-hint" style={{ textAlign: "center" }}>Yours since {fmtDate(pet.gotAt)}</p>
        </div>
      )}
    </Modal>
  );
}
