"use client";

import { use, useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import Icon from "@/app/components/Icon";
import Modal, { Sheet } from "@/app/components/Modal";
import ExercisePicker from "@/app/components/ExercisePicker";
import RestTimerBar, { useRestTimer } from "@/app/components/RestTimer";
import LiftCard from "@/app/components/session/LiftCard";
import CardioCard from "@/app/components/session/CardioCard";
import ActivityPicker from "@/app/components/ActivityPicker";
import StravaSend from "@/app/components/session/StravaSend";
import { FinishPet } from "@/app/components/pets/Egg";
import WorkoutPet, { petReact } from "@/app/components/pets/WorkoutPet";
import { useMe } from "@/app/components/MeContext";
import { api } from "@/lib/client";
import { keepPage, readKit, refreshKit, useWorkout, type FinishResult } from "@/lib/offline";
import { localSummary, startingSets, tmpId } from "@/lib/workoutOps";
import { fmtDistance, fmtDuration, fmtPace, fmtWeight, kgTo, M_PER_MI, type DistanceUnit, type WeightUnit } from "@/lib/units";
import type { BlockDTO, LiftBlockDTO, RecordHit, SessionDTO } from "@/lib/types";

function elapsedOf(s: SessionDTO) {
  const end = s.endedAt ? Date.parse(s.endedAt) : Date.now();
  let paused = s.pausedS;
  if (!s.endedAt && s.pausedAt) paused += (Date.now() - Date.parse(s.pausedAt)) / 1000;
  return Math.max(0, (end - Date.parse(s.startedAt)) / 1000 - paused);
}

/** datetime-local value in local time */
function toLocalInput(iso: string) {
  const d = new Date(iso);
  const p = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}`;
}

export default function SessionPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  const router = useRouter();
  const { me, reloadMe } = useMe();
  const { s, error, problem, result, act, flush, forget } = useWorkout(Number(id));
  const rest = useRestTimer(Number(id));
  const [, tick] = useState(0);
  const [picker, setPicker] = useState(false);
  const [cardioPick, setCardioPick] = useState(false);
  const [menu, setMenu] = useState(false);
  const [rename, setRename] = useState(false);
  const [showSummary, setShowSummary] = useState(false);
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState(false);
  const [confirmFinish, setConfirmFinish] = useState(false);

  const finished = !!s?.endedAt;

  useEffect(() => {
    if (finished) return;
    const t = setInterval(() => tick(x => x + 1), 1000);
    return () => clearInterval(t);
  }, [finished]);

  // Get ready for losing the connection: what exercises start with, and this page itself.
  useEffect(() => {
    refreshKit().catch(() => {});
    keepPage(`/session/${id}`).then(() => keepPage("/"));
  }, [id]);

  // Rest after a completed set. Inside a superset, only rest after the last exercise of the round.
  const onSetDone = useCallback((block: LiftBlockDTO, record: boolean) => {
    if (!s) return;
    petReact(record ? "record" : "set");
    if (block.superset != null) {
      const group = s.blocks.filter(b => b.superset === block.superset);
      const idx = group.findIndex(b => b.id === block.id);
      if (idx < group.length - 1) {
        const next = group[idx + 1];
        document.getElementById(`block-${next.id}`)?.scrollIntoView({ behavior: "smooth", block: "center" });
        return;
      }
    }
    rest.start(block.restS, block.exercise.displayName);
  }, [s, rest]);

  // Group consecutive superset blocks for rendering.
  const groups = useMemo(() => {
    const out: BlockDTO[][] = [];
    for (const b of s?.blocks ?? []) {
      const last = out[out.length - 1];
      if (last && b.superset != null && last[0].superset === b.superset) last.push(b);
      else out.push([b]);
    }
    return out;
  }, [s?.blocks]);

  if (error) return <div className="empty-state"><div className="empty-state-title">{error}</div><Link href="/" className="btn-secondary">Back</Link></div>;
  if (!s) return <div className="loading">Loading…</div>;

  const pending = s.blocks.reduce((n, b) => n + (b.kind === "lift" ? b.sets.filter(x => !x.done).length : b.cardio.done ? 0 : 1), 0);
  const doneSets = s.blocks.reduce((n, b) => n + (b.kind === "lift" ? b.sets.filter(x => x.done && x.kind !== "warmup").length : 0), 0);
  const volume = s.blocks.reduce((v, b) => v + (b.kind === "lift" ? b.sets.filter(x => x.done && x.kind !== "warmup").reduce((a, x) => a + (x.weightKg ?? 0) * (x.reps ?? 0), 0) : 0), 0);

  async function finish() {
    setConfirmFinish(false);
    if (!s!.blocks.some(b => (b.kind === "lift" ? b.sets.some(x => x.done) : b.cardio.done))) {
      return setErr("Nothing logged yet. Complete at least one set or cardio entry, or discard the workout.");
    }
    setBusy(true); setErr("");
    rest.stop();
    try {
      // blur any focused input first so its value is saved
      (document.activeElement as HTMLElement | null)?.blur();
      await new Promise(r => setTimeout(r, 150));
      act({ t: "finish" });
      await flush();
      setShowSummary(true);
    } finally { setBusy(false); }
  }

  async function discard() {
    if (!confirm(finished ? "Delete this workout permanently?" : "Discard this workout? Nothing will be saved.")) return;
    setErr("");
    try { await api(`/api/sessions/${id}`, { method: "DELETE" }); }
    catch (e) { return setErr(`${(e as Error).message} Deleting a workout needs a connection.`); }
    rest.stop();
    forget();
    router.replace(finished ? "/history" : "/");
  }

  async function addExercises(ids: number[], superset: boolean) {
    setErr("");
    // One made a moment ago isn't in the phone's list yet.
    if (!ids.every(i => readKit()?.exercises.some(e => e.id === i))) await refreshKit().catch(() => {});
    setPicker(false);
    const kit = readKit();
    if (!ids.every(i => kit?.exercises.some(e => e.id === i))) return setErr("Can't reach AstroFit, and that exercise isn't saved on this phone yet.");
    act({ t: "addLift", group: superset && ids.length > 1 ? Date.now() % 1_000_000 : null, items: ids.map(exerciseId => ({ tmp: tmpId(), exerciseId, sets: startingSets(kit, exerciseId) })) });
    setTimeout(() => window.scrollTo({ top: document.body.scrollHeight, behavior: "smooth" }), 50);
  }

  async function addCardio(activityTypeId: number) {
    setErr("");
    if (!readKit()?.activities.some(a => a.id === activityTypeId)) await refreshKit().catch(() => {});
    setCardioPick(false);
    if (!readKit()?.activities.some(a => a.id === activityTypeId)) return setErr("Can't reach AstroFit, and that activity isn't saved on this phone yet.");
    act({ t: "addCardio", tmp: tmpId(), activityTypeId });
  }

  return (
    <div className={`session-page ${rest.active ? "has-rest" : ""}`}>
      <div className="session-head-top">
        <button className="icon-btn" onClick={() => router.push(finished ? "/history" : "/")} aria-label="Back"><Icon name="back" /></button>
        {!finished ? (
          <div className="session-clock">
            <span className={`clock ${s.pausedAt ? "paused" : ""}`}>{fmtDuration(elapsedOf(s))}</span>
            <button className="icon-btn" onClick={() => act({ t: s.pausedAt ? "resume" : "pause" })} aria-label={s.pausedAt ? "Resume" : "Pause"}>
              <Icon name={s.pausedAt ? "play" : "pause"} size={16} />
            </button>
          </div>
        ) : <span className="badge badge-cyan">Editing</span>}
        {!finished
          ? <button className="btn-primary btn-sm finish-btn" onClick={() => setConfirmFinish(true)} disabled={busy}>{busy ? "Saving…" : "Finish"}</button>
          : <button className="btn-secondary btn-sm" onClick={() => router.push("/history")}>Done</button>}
      </div>
      <div className="session-head">
        <button className="session-title" onClick={() => setRename(true)}>{s.name} <Icon name="edit" size={14} /></button>
        <div className="session-meta">
          {doneSets} sets · {fmtWeight(volume, me.weightUnit) || 0} {me.weightUnit}
          {finished && <> · {new Date(s.startedAt).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" })} · {fmtDuration(elapsedOf(s), { long: true })}</>}
          <button className="icon-btn" onClick={() => setMenu(true)} aria-label="Workout options"><Icon name="more" size={16} /></button>
        </div>
        {s.notes && <p className="session-notes" onClick={() => setRename(true)}>{s.notes}</p>}
        {(err || problem) && <p className="form-error">{err || problem}</p>}
      </div>

      {s.blocks.length === 0 && (
        <div className="empty-state" style={{ padding: "40px 16px" }}>
          <div className="empty-state-title">Empty workout</div>
          <div className="empty-state-desc">Add lifts, cardio, or both.</div>
        </div>
      )}

      <div className="blocks">
        {groups.map(g => {
          const cards = g.map(b => (
            <div key={b.id} id={`block-${b.id}`}>
              {b.kind === "lift"
                ? <LiftCard block={b} finished={finished} act={act} onSetDone={onSetDone}
                    canSupersetNext={(() => { const all = s.blocks; const k = all.findIndex(x => x.id === b.id); return all[k + 1]?.kind === "lift"; })()}
                    inSuperset={g.length > 1} />
                : <CardioCard block={b} finished={finished} act={act} />}
            </div>
          ));
          return g.length > 1
            ? <div key={"g" + g[0].id} className="superset-group"><div className="superset-label"><Icon name="link" size={12} /> Superset</div>{cards}</div>
            : cards[0];
        })}
      </div>

      <div className="session-actions">
        {!finished && err && <p className="form-error" style={{ margin: 0 }}>{err}</p>}
        {!finished && <button className="btn-primary btn-lg finish-btn" onClick={() => setConfirmFinish(true)} disabled={busy}><Icon name="check" /> {busy ? "Saving…" : "Finish workout"}</button>}
        <button className="btn-secondary btn-lg" onClick={() => setPicker(true)}><Icon name="plus" /> Add exercises</button>
        <button className="btn-secondary btn-lg" onClick={() => setCardioPick(true)}><Icon name="run" /> Add cardio</button>
        <button className="btn-danger" onClick={discard}>{finished ? "Delete workout" : "Discard workout"}</button>
        {finished && <StravaSend sessionId={s.id} startedAt={s.startedAt} source={s.source} />}
      </div>

      {!finished && <WorkoutPet lifted={rest.active} />}
      <RestTimerBar t={rest} />

      {picker && <ExercisePicker onClose={() => setPicker(false)} onPick={addExercises} />}
      {cardioPick && <ActivityPicker onClose={() => setCardioPick(false)} onPick={addCardio} />}
      {menu && <Sheet title="Workout" onClose={() => setMenu(false)} actions={[
        { label: "Rename / notes", onClick: () => setRename(true) },
        { label: "Save as routine", onClick: async () => {
          try { await flush(); const r = await api<{ id: number }>("/api/routines", { body: { fromSessionId: s.id } }); router.push(`/routines/${r.id}`); }
          catch (e) { setErr((e as Error).message); }
        } },
        { label: finished ? "Delete workout" : "Discard workout", danger: true, onClick: discard },
      ]} />}
      {rename && <MetaModal s={s} onClose={() => setRename(false)} onSave={b => { act({ t: "meta", ...b }); setRename(false); }} />}
      {confirmFinish && (
        <Modal title="Finish workout?" onClose={() => setConfirmFinish(false)} footer={<>
          <button className="btn-secondary" onClick={() => setConfirmFinish(false)}>Keep going</button>
          <button className="btn-primary finish-btn" onClick={finish}><Icon name="check" /> Finish</button>
        </>}>
          <p style={{ margin: 0 }}>
            {fmtDuration(elapsedOf(s), { long: true })} · {doneSets} {doneSets === 1 ? "set" : "sets"} done.
            {pending > 0
              ? <> <b>{pending} unfinished {pending === 1 ? "entry" : "entries"}</b> will be removed.</>
              : " Everything is ticked off."}
          </p>
        </Modal>
      )}
      {showSummary && finished && <SummaryModal data={result ?? { summary: localSummary(s), records: [] }} saved={!!result} onClose={() => { reloadMe(); router.replace("/"); }} />}
    </div>
  );
}

function MetaModal({ s, onClose, onSave }: { s: SessionDTO; onClose: () => void; onSave: (b: { name: string; notes: string | null; startedAt?: string; endedAt?: string }) => void }) {
  const [name, setName] = useState(s.name);
  const [notes, setNotes] = useState(s.notes ?? "");
  const [start, setStart] = useState(toLocalInput(s.startedAt));
  const [end, setEnd] = useState(s.endedAt ? toLocalInput(s.endedAt) : "");
  return (
    <Modal title="Workout details" onClose={onClose} footer={<button className="btn-primary" onClick={() => onSave({
      name, notes: notes.trim() || null,
      ...(s.endedAt ? { startedAt: new Date(start).toISOString(), endedAt: new Date(end).toISOString() } : {}),
    })}>Save</button>}>
      <div className="form-stack">
        <div className="form-group"><label className="form-label">Name</label><input className="form-input" value={name} onChange={e => setName(e.target.value)} /></div>
        <div className="form-group"><label className="form-label">Notes</label><textarea className="form-textarea" value={notes} onChange={e => setNotes(e.target.value)} /></div>
        {s.endedAt && (
          <div className="form-grid-2">
            <div className="form-group"><label className="form-label">Started</label><input type="datetime-local" className="form-input" value={start} onChange={e => setStart(e.target.value)} /></div>
            <div className="form-group"><label className="form-label">Ended</label><input type="datetime-local" className="form-input" value={end} onChange={e => setEnd(e.target.value)} /></div>
          </div>
        )}
      </div>
    </Modal>
  );
}

function recordValue(r: RecordHit, wu: WeightUnit, du: DistanceUnit) {
  const v = Number(r.value);
  if (r.kind === "distance") return `${fmtDistance(v, du)} ${du}`;
  if (r.kind === "duration") return fmtDuration(v);
  if (r.kind === "pace") return fmtPace(v * (du === "mi" ? M_PER_MI : 1000), du);
  return `${fmtWeight(v, wu)} ${wu}`;
}

function SummaryModal({ data, saved, onClose }: { data: FinishResult; saved: boolean; onClose: () => void }) {
  const { me } = useMe();
  const s = data.summary;
  return (
    <Modal title="Workout complete" onClose={onClose} footer={<button className="btn-primary btn-full" onClick={onClose}>Done</button>}>
      <div className="summary-name">{s.name}</div>
      <div className="summary-grid">
        <div><div className="stat-card-label">Time</div><div className="stat-card-value sm">{fmtDuration(s.durationS, { long: true })}</div></div>
        {s.hasLift && <div><div className="stat-card-label">Sets</div><div className="stat-card-value sm">{s.liftSets}</div></div>}
        {s.hasLift && <div><div className="stat-card-label">Volume</div><div className="stat-card-value sm">{Math.round(kgTo(s.volumeKg, me.weightUnit)).toLocaleString()} <small>{me.weightUnit}</small></div></div>}
        {s.hasCardio && <div><div className="stat-card-label">Cardio</div><div className="stat-card-value sm">{fmtDuration(s.cardioS, { long: true })}</div></div>}
        {s.cardioM > 0 && <div><div className="stat-card-label">Distance</div><div className="stat-card-value sm">{fmtDistance(s.cardioM, me.distanceUnit)} <small>{me.distanceUnit}</small></div></div>}
      </div>
      {data.pet && <FinishPet result={data.pet} />}
      {data.records.length > 0 && (
        <>
          <div className="section-label" style={{ marginTop: 18 }}>New records</div>
          <ul className="record-list">
            {data.records.map((r, i) => (
              <li key={i}><span>{r.exercise}</span><span className="text-muted">{r.label}</span><b>{recordValue(r, me.weightUnit, me.distanceUnit)}</b></li>
            ))}
          </ul>
        </>
      )}
      {saved
        ? <StravaSend sessionId={s.id} startedAt={s.startedAt} source={s.source} />
        : <p className="offline-note">Saved on this phone. It goes to AstroFit, and any new records{me.pet ? " or eggs" : ""} show up, when you&apos;re back online.</p>}
    </Modal>
  );
}
