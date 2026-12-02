"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import Icon from "@/app/components/Icon";
import Modal from "@/app/components/Modal";
import { api } from "@/lib/client";
import { equipmentLabel } from "@/lib/exerciseSeed";
import type { BalanceCheck, BalanceRec } from "@/lib/types";

// Mirrors LOW and TARGET in lib/balance.ts (that file is server-only).
const LOW = 4;
const TARGET = 10;
const SNOOZE_KEY = "astrofit.balanceSnooze";
const SNOOZE_DAYS = 7;

function readSnoozed(): Record<string, number> {
  try {
    const all = JSON.parse(localStorage.getItem(SNOOZE_KEY) ?? "{}") as Record<string, number>;
    return Object.fromEntries(Object.entries(all).filter(([, until]) => until > Date.now()));
  } catch { return {}; }
}

/** "Balance check": a bar per body part, then what you've been skipping and a button to fix it. */
export default function BalanceCard({ data }: { data: BalanceCheck }) {
  const [snoozed, setSnoozed] = useState<Record<string, number>>({});
  const [open, setOpen] = useState<BalanceRec | null>(null);
  useEffect(() => setSnoozed(readSnoozed()), []);

  function snooze(part: string) {
    const next = { ...readSnoozed(), [part]: Date.now() + SNOOZE_DAYS * 86400_000 };
    localStorage.setItem(SNOOZE_KEY, JSON.stringify(next));
    setSnoozed(next);
  }

  if (!data.enough) {
    return (
      <div className="card">
        <div className="card-header"><span className="card-title">Balance check</span><Icon name="target" className="text-cyan" /></div>
        <p className="text-muted" style={{ fontSize: 13 }}>
          Log {3 - data.sessions} more lifting workout{3 - data.sessions === 1 ? "" : "s"} and this will tell you which body parts you&apos;re skipping, with exercises to fix it.
        </p>
      </div>
    );
  }

  const recs = data.recs.filter(r => !snoozed[r.part]);
  const hidden = data.recs.length - recs.length;

  return (
    <div className="card">
      <div className="card-header"><span className="card-title">Balance check · last 4 weeks</span><span className="row-sub">sets / week</span></div>

      <div className="balance-bars">
        {data.parts.map(p => {
          const lowest = Math.min(...p.muscles.map(m => m.weekly));
          const state = lowest < 1 ? "missing" : lowest < LOW ? "low" : p.weekly >= TARGET ? "great" : "ok";
          return (
            <div key={p.id} className={`balance-row ${state}`}
              title={p.muscles.map(m => `${m.label}: ${m.weekly}/wk`).join("\n")}>
              <span className="balance-label">{p.label}</span>
              <span className="balance-track">
                <span className="balance-fill" style={{ width: `${Math.min(100, (p.weekly / (TARGET * 1.5)) * 100)}%` }} />
                <span className="balance-mark" style={{ left: `${(LOW / (TARGET * 1.5)) * 100}%` }} />
              </span>
              <span className="balance-val">{p.weekly}</span>
            </div>
          );
        })}
      </div>
      <p className="form-hint" style={{ marginTop: 6 }}>Average sets per muscle. The line is {LOW} a week: under it, the muscle is slipping. {TARGET}+ is a solid week.</p>

      {recs.length === 0 ? (
        <p className="balance-good">
          <Icon name="check" size={14} /> {hidden ? "Nothing else to flag." : `Nicely balanced. Every muscle got at least ${LOW} sets a week.`}
        </p>
      ) : recs.map(r => (
        <div key={r.part} className={`balance-rec ${r.severity}`}>
          <div className="balance-rec-title">
            <Icon name="target" size={15} /> {r.title}
            <span className={`badge ${r.severity === "missing" ? "badge-red" : "badge-gold"}`}>{r.severity === "missing" ? "Skipped" : "Low"}</span>
          </div>
          <ul className="balance-lines">{r.lines.map((l, i) => <li key={i}>{l}</li>)}</ul>
          <div className="balance-actions">
            <button className="btn-primary btn-sm" onClick={() => setOpen(r)}><Icon name="dumbbell" size={13} /> Show exercises</button>
            <button className="btn-ghost btn-sm" onClick={() => snooze(r.part)}>Not now</button>
          </div>
        </div>
      ))}
      {hidden > 0 && (
        <button className="btn-ghost btn-sm" style={{ marginTop: 6 }} onClick={() => { localStorage.removeItem(SNOOZE_KEY); setSnoozed({}); }}>
          Show {hidden} hidden
        </button>
      )}

      {open && <FixModal rec={open} onClose={() => setOpen(null)} />}
    </div>
  );
}

function FixModal({ rec, onClose }: { rec: BalanceRec; onClose: () => void }) {
  const router = useRouter();
  const [active, setActive] = useState<{ id: number } | null>(null);
  const [picked, setPicked] = useState<Set<number>>(() => new Set(rec.quick.blocks.map(b => b.exerciseId!)));
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");

  useEffect(() => {
    api<{ session: { id: number } | null }>("/api/sessions/active").then(r => setActive(r.session)).catch(() => {});
  }, []);

  function toggle(id: number) {
    setPicked(prev => { const n = new Set(prev); if (n.has(id)) n.delete(id); else n.add(id); return n; });
  }

  // Start with the exercises ticked, using the quick session's sets/reps where it has them.
  async function startSession() {
    setBusy(true); setErr("");
    try {
      const byId = new Map(rec.quick.blocks.map(b => [b.exerciseId, b]));
      const blocks = rec.exercises.filter(e => picked.has(e.id)).map(e => byId.get(e.id) ?? {
        kind: "lift" as const, superset: null, exerciseId: e.id, activityTypeId: null, setsCount: 3,
        repMin: e.logType === "time" ? null : 10, repMax: e.logType === "time" ? null : 15, targetWeightKg: null,
        restS: 75, targetDurationS: null, targetDistanceM: null, notes: e.cue,
      });
      const s = await api<{ id: number }>("/api/sessions", { body: { name: rec.quick.name, blocks } });
      router.push(`/session/${s.id}`);
    } catch (e) { setErr((e as Error).message); setBusy(false); }
  }

  async function addToActive() {
    if (!active) return;
    setBusy(true); setErr("");
    try {
      await api(`/api/sessions/${active.id}/blocks`, { body: { exerciseIds: rec.exercises.filter(e => picked.has(e.id)).map(e => e.id) } });
      router.push(`/session/${active.id}`);
    } catch (e) { setErr((e as Error).message); setBusy(false); }
  }

  const n = picked.size;
  return (
    <Modal title={`${rec.label}: what to do`} onClose={onClose} wide footer={
      <>
        {active && <button className="btn-secondary" disabled={busy || !n} onClick={addToActive}><Icon name="plus" size={14} /> Add to current workout</button>}
        <button className="btn-primary" disabled={busy || !n} onClick={startSession}><Icon name="play" size={14} /> Start {n}-exercise session</button>
      </>
    }>
      <div className="form-stack">
        {err && <p className="form-error">{err}</p>}
        <p className="text-muted" style={{ fontSize: 13, margin: 0 }}>{rec.why}</p>
        {rec.targets.map(t => {
          const list = rec.exercises.filter(e => e.for.includes(t.id));
          if (!list.length) return null;
          return (
            <div key={t.id}>
              <div className="section-label" style={{ marginBottom: 6 }}>{t.label} · {t.weekly} sets/week now</div>
              <div className="balance-ex-list">
                {list.map(e => (
                  <label key={e.id} className={`balance-ex ${picked.has(e.id) ? "on" : ""}`}>
                    <input type="checkbox" checked={picked.has(e.id)} onChange={() => toggle(e.id)} />
                    <span className="balance-ex-body">
                      <span className="balance-ex-name">
                        {e.displayName}
                        {e.timesDone > 0
                          ? <span className="badge badge-cyan">done {e.timesDone}×</span>
                          : <span className="badge badge-dim">new</span>}
                        {e.equipment === "bodyweight" && <span className="badge badge-dim">{equipmentLabel(e.equipment)}</span>}
                      </span>
                      {e.cue && <span className="balance-ex-cue">{e.cue}</span>}
                    </span>
                    <Link href={`/exercises/${e.id}`} className="balance-ex-link" aria-label={`About ${e.displayName}`} onClick={ev => ev.stopPropagation()}>
                      <Icon name="chevron" size={14} />
                    </Link>
                  </label>
                ))}
              </div>
            </div>
          );
        })}
        <p className="form-hint" style={{ margin: 0 }}>
          The session is 3 sets each, 10–15 reps on the smaller moves and 8–12 on the big ones, with the form tip as the exercise note. Twice a week, that clears the flag in about three weeks.
        </p>
      </div>
    </Modal>
  );
}
