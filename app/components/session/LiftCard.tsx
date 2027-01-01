"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import Icon from "@/app/components/Icon";
import Modal, { Sheet } from "@/app/components/Modal";
import ExercisePicker from "@/app/components/ExercisePicker";
import { useMe } from "@/app/components/MeContext";
import { useReachable } from "@/lib/net";
import { readKit } from "@/lib/offline";
import { startingSets, tmpId, type BlockPatch, type OpBody, type SetPatch } from "@/lib/workoutOps";
import { api, parseNum } from "@/lib/client";
import { e1rm, fmtDuration, fmtWeight, parseDuration, toKg } from "@/lib/units";
import type { ExerciseDTO, LiftBlockDTO, SetDTO, SetKind } from "@/lib/types";

type Draft = { w: string; r: string; d: string };

const KIND_LABEL: Record<SetKind, string> = { normal: "", warmup: "W", drop: "D", failure: "F" };

export function setLabels(sets: { kind: SetKind }[]) {
  let n = 0;
  return sets.map(s => (s.kind === "warmup" ? "W" : s.kind === "drop" ? "D" : (++n, s.kind === "failure" ? `${n}F` : String(n))));
}

export default function LiftCard({ block, finished, act, onSetDone, canSupersetNext, inSuperset }: {
  block: LiftBlockDTO;
  finished: boolean;
  act: (op: OpBody) => void;
  /** `record`: that set beat the best estimated max from earlier workouts. */
  onSetDone: (block: LiftBlockDTO, record: boolean) => void;
  canSupersetNext: boolean;
  inSuperset: boolean;
}) {
  const { me } = useMe();
  const online = useReachable();
  const unit = me.weightUnit;
  const lt = block.exercise.logType;
  const [drafts, setDrafts] = useState<Record<number, Draft>>({});
  const [menu, setMenu] = useState(false);
  const [setSheet, setSetSheet] = useState<SetDTO | null>(null);
  const [modal, setModal] = useState<null | "range" | "rest" | "note" | "swap">(null);
  const [alts, setAlts] = useState<ExerciseDTO[] | null>(null);
  const [err, setErr] = useState("");
  // The field being typed in gets a − / + bar under its row, like Strong's keypad.
  const [focus, setFocus] = useState<{ id: number; k: keyof Draft } | null>(null);
  // Swipe a set left to reveal Delete, like Strong. Only one row is open at a time.
  const [swipe, setSwipe] = useState<{ id: number; dx: number } | null>(null);
  const touch = useRef<{ id: number; x: number; y: number; base: number; horizontal: boolean | null } | null>(null);

  // Keep drafts in sync with server sets (new/removed sets), without clobbering what's being typed.
  useEffect(() => {
    setDrafts(prev => {
      const next: Record<number, Draft> = {};
      for (const s of block.sets) {
        next[s.id] = prev[s.id] ?? {
          w: s.weightKg != null ? fmtWeight(s.weightKg, unit) : "",
          r: s.reps != null ? String(s.reps) : "",
          d: s.durationS != null ? fmtDuration(s.durationS) : "",
        };
      }
      return next;
    });
  }, [block.sets, unit]);

  const labels = setLabels(block.sets);

  function valuesFor(s: SetDTO, i: number) {
    const d = drafts[s.id] ?? { w: "", r: "", d: "" };
    const prev = block.previous[i];
    const w = parseNum(d.w);
    const r = parseNum(d.r);
    const dur = d.d ? parseDuration(d.d) : null;
    return {
      weightKg: w != null ? toKg(w, unit) : prev?.weightKg ?? null,
      reps: r != null ? Math.round(r) : prev?.reps ?? null,
      durationS: dur ?? prev?.durationS ?? null,
    };
  }

  function patchSet(s: SetDTO, patch: SetPatch) {
    setErr("");
    act({ t: "set", id: s.id, patch });
  }

  function commit(s: SetDTO) {
    const d = drafts[s.id];
    if (!d) return;
    const w = parseNum(d.w);
    const r = parseNum(d.r);
    const body: SetPatch = {
      weightKg: w != null ? toKg(w, unit) : null,
      reps: r != null ? Math.round(r) : null,
      durationS: d.d ? parseDuration(d.d) : null,
    };
    if (body.weightKg === s.weightKg && body.reps === s.reps && body.durationS === s.durationS) return;
    patchSet(s, body);
  }

  function toggleDone(s: SetDTO, i: number) {
    if (s.done) return patchSet(s, { done: false });
    const v = valuesFor(s, i);
    if (lt === "time" ? !v.durationS : !v.reps) { setErr(lt === "time" ? "Enter a time first" : "Enter reps first"); return; }
    setDrafts(p => ({
      ...p,
      [s.id]: {
        w: v.weightKg != null ? fmtWeight(v.weightKg, unit) : p[s.id]?.w ?? "",
        r: v.reps != null ? String(v.reps) : "",
        d: v.durationS != null ? fmtDuration(v.durationS) : "",
      },
    }));
    patchSet(s, { ...v, done: true });
    if (finished) return;
    const max = lt === "weight_reps" && s.kind !== "warmup" && v.weightKg && v.reps ? e1rm(v.weightKg, v.reps) : 0;
    const today = Math.max(0, ...block.sets.filter(x => x.done && x.id !== s.id && x.kind !== "warmup" && x.weightKg && x.reps).map(x => e1rm(x.weightKg!, x.reps!)));
    onSetDone(block, block.bestE1rmKg != null && max > Math.max(block.bestE1rmKg, today) + 1e-6);
  }

  const blockPatch = (patch: BlockPatch) => act({ t: "block", id: block.id, patch });
  const addSet = () => act({ t: "addSet", block: block.id, tmp: tmpId() });

  function removeSet(s: SetDTO) {
    setErr("");
    setSwipe(null);
    act({ t: "delSet", id: s.id });
  }

  function removeLastSet() {
    const last = block.sets[block.sets.length - 1];
    if (!last) return;
    if (last.done && !confirm("The last set is already logged. Remove it anyway?")) return;
    removeSet(last);
  }

  const SWIPE_OPEN = -84;
  function onTouchStart(s: SetDTO, e: React.TouchEvent) {
    const t = e.touches[0];
    touch.current = { id: s.id, x: t.clientX, y: t.clientY, base: swipe?.id === s.id ? swipe.dx : 0, horizontal: null };
    if (swipe && swipe.id !== s.id) setSwipe(null);
  }
  function onTouchMove(e: React.TouchEvent) {
    const st = touch.current;
    if (!st) return;
    const t = e.touches[0];
    const dx = t.clientX - st.x, dy = t.clientY - st.y;
    // Decide once per gesture, so scrolling the page never drags a row sideways.
    if (st.horizontal === null && Math.abs(dx) + Math.abs(dy) > 8) st.horizontal = Math.abs(dx) > Math.abs(dy) * 1.2;
    if (!st.horizontal) return;
    setSwipe({ id: st.id, dx: Math.max(-120, Math.min(0, st.base + dx)) });
  }
  function onTouchEnd() {
    const st = touch.current;
    touch.current = null;
    if (!st?.horizontal) return;
    setSwipe(w => (w && w.id === st.id && w.dx < SWIPE_OPEN / 2 ? { id: st.id, dx: SWIPE_OPEN } : null));
  }

  async function openSwap() {
    setErr("");
    try { setAlts(await api<ExerciseDTO[]>(`/api/exercises/${block.exercise.id}/alternatives`, { timeoutMs: 8000 })); }
    catch (e) {
      const all = readKit()?.exercises.filter(x => x.id !== block.exercise.id);
      if (!all) return setErr((e as Error).message);
      // The same picks the server makes: same movement first, then the same muscle.
      const same = all.filter(x => x.pattern && x.pattern === block.exercise.pattern);
      setAlts([...same, ...all.filter(x => !same.includes(x) && x.primary.some(m => block.exercise.primary.includes(m)))].slice(0, 40));
    }
    setModal("swap");
  }

  const sug = block.suggestion;
  const wLabel = unit.toUpperCase();

  return (
    <div className={`lift-card ${inSuperset ? "in-superset" : ""}`}>
      <div className="lift-head">
        {online
          ? <Link href={`/exercises/${block.exercise.id}`} className="lift-name">{block.exercise.displayName}</Link>
          : <span className="lift-name">{block.exercise.displayName}</span>}
        <button className="icon-btn" onClick={() => setMenu(true)} aria-label="Exercise options"><Icon name="more" /></button>
      </div>

      <div className="lift-chips">
        {lt === "weight_reps" && (
          <button className="mini-chip" onClick={() => setModal("range")}>
            {block.repMin != null ? `${block.repMin}–${block.repMax} reps` : sug ? `${sug.repMin}–${sug.repMax} reps (auto)` : "Set rep range"}
          </button>
        )}
        {!finished && <button className="mini-chip" onClick={() => setModal("rest")}><Icon name="timer" size={12} /> {block.restS ? fmtDuration(block.restS) : "Off"}</button>}
        {block.stickyNote
          ? <button className="mini-chip note" onClick={() => setModal("note")}><Icon name="note" size={12} /> {block.stickyNote}</button>
          : <button className="mini-chip ghost" onClick={() => setModal("note")}><Icon name="note" size={12} /> Note</button>}
      </div>

      {!finished && sug && !sug.stalled && (
        <div className={`coach coach-${sug.status}`}>
          {sug.status === "increase" && <span><Icon name="up" size={14} /> <b>Add weight:</b> you hit {sug.repMax} reps at {fmtWeight(sug.lastWeightKg, unit)} {unit} — try <b>{fmtWeight(sug.nextWeightKg, unit)} {unit}</b></span>}
          {sug.status === "build" && <span>Stay at {fmtWeight(sug.lastWeightKg, unit)} {unit} and push every set to {sug.repMax} reps.</span>}
          {sug.status === "hold" && <span>Repeat {fmtWeight(sug.lastWeightKg, unit)} {unit} — get every set to at least {sug.repMin} reps.</span>}
        </div>
      )}
      {!finished && sug?.stalled && (
        <div className="coach coach-stalled">
          <span><b>No new best in {sug.stalled.sessions} sessions.</b> A lighter week often fixes that: {fmtWeight(sug.stalled.resetWeightKg, unit)} {unit}, then build back up.</span>
          <button type="button" className="mini-chip" onClick={() => setDrafts(x => {
            const next = { ...x };
            for (const s of block.sets) if (!s.done) next[s.id] = { ...(next[s.id] ?? { w: "", r: "", d: "" }), w: fmtWeight(sug.stalled!.resetWeightKg, unit) };
            return next;
          })}>Use {fmtWeight(sug.stalled.resetWeightKg, unit)} {unit}</button>
        </div>
      )}

      {err && <p className="form-error" style={{ margin: "6px 0" }}>{err}</p>}

      <div className={`set-table lt-${lt}`}>
        <div className="set-row set-head">
          <span>Set</span><span>Previous</span>
          {lt === "weight_reps" && <><span>{wLabel}</span><span>Reps</span></>}
          {lt === "reps" && <><span>+{wLabel}</span><span>Reps</span></>}
          {lt === "time" && <span className="span2">Time</span>}
          <span><Icon name="check" size={14} /></span>
        </div>
        {block.sets.map((s, i) => {
          const d = drafts[s.id] ?? { w: "", r: "", d: "" };
          const p = block.previous[i];
          const prevText = !p ? "—" : lt === "time" ? fmtDuration(p.durationS) : lt === "reps" ? `${p.weightKg ? `+${fmtWeight(p.weightKg, unit)} × ` : ""}${p.reps ?? "–"}` : `${fmtWeight(p.weightKg, unit) || 0} × ${p.reps ?? "–"}`;
          const ph = (k: "w" | "r" | "d") => !p ? "" : k === "w" ? fmtWeight(p.weightKg, unit) : k === "r" ? String(p.reps ?? "") : fmtDuration(p.durationS);
          const setD = (k: keyof Draft, v: string) => setDrafts(x => ({ ...x, [s.id]: { ...d, [k]: v } }));
          const dx = swipe?.id === s.id ? swipe.dx : 0;
          const focusOn = (k: keyof Draft) => () => setFocus({ id: s.id, k });
          const blur = () => { setFocus(null); commit(s); };
          const stepK = focus?.id === s.id && !s.done ? focus.k : null;
          return (
            <div key={s.id} className="set-swipe">
            {dx < 0 && <button className="set-swipe-del" onClick={() => removeSet(s)} aria-label={`Delete set ${labels[i]}`}><Icon name="trash" size={16} /> Delete</button>}
            <div className={`set-row ${s.done ? "done" : ""} kind-${s.kind}`} style={dx ? { transform: `translateX(${dx}px)` } : undefined}
              onTouchStart={e => onTouchStart(s, e)} onTouchMove={onTouchMove} onTouchEnd={onTouchEnd} onTouchCancel={onTouchEnd}>
              <button className="set-label" onClick={() => setSetSheet(s)}>{labels[i]}</button>
              <span className="set-prev">{prevText}</span>
              {lt !== "time" && (
                <input className="set-input" inputMode="decimal" value={d.w} placeholder={ph("w")}
                  onChange={e => setD("w", e.target.value.replace(/[^\d.,]/g, ""))} onFocus={focusOn("w")} onBlur={blur} aria-label="Weight" />
              )}
              {lt !== "time" && (
                <input className="set-input" inputMode="numeric" value={d.r} placeholder={ph("r")}
                  onChange={e => setD("r", e.target.value.replace(/\D/g, ""))} onFocus={focusOn("r")} onBlur={blur} aria-label="Reps" />
              )}
              {lt === "time" && (
                <input className="set-input span2" inputMode="numeric" value={d.d} placeholder={ph("d") || "m:ss"}
                  onChange={e => setD("d", e.target.value.replace(/[^\d:]/g, ""))} onFocus={focusOn("d")} onBlur={blur} aria-label="Time" />
              )}
              <button className={`set-check ${s.done ? "on" : ""}`} onClick={() => toggleDone(s, i)} aria-label={s.done ? "Mark not done" : "Complete set"}>
                <Icon name="check" size={16} />
              </button>
            </div>
            {stepK && <Stepper k={stepK} unit={unit} value={d[stepK] || ph(stepK)} onStep={v => setD(stepK, v)} />}
            </div>
          );
        })}
      </div>
      <div className="set-btns">
        <button className="add-set-btn" onClick={addSet}>+ Add set</button>
        {block.sets.length > 0 && <button className="add-set-btn remove-set-btn" onClick={removeLastSet} aria-label="Remove the last set">− Remove set</button>}
      </div>
      {block.sets.length > 1 && <p className="set-hint">Swipe a set left to delete it.</p>}

      {menu && (
        <Sheet title={block.exercise.displayName} onClose={() => setMenu(false)} actions={[
          { label: inSuperset ? "Remove from superset" : "Superset with next exercise", onClick: () => act({ t: "superset", id: block.id, group: Date.now() % 1_000_000 }), hidden: !inSuperset && !canSupersetNext },
          { label: "Replace exercise", onClick: openSwap },
          { label: "Rep range", onClick: () => setModal("range"), hidden: lt !== "weight_reps" },
          { label: "Rest timer", onClick: () => setModal("rest") },
          { label: "Note", onClick: () => setModal("note") },
          { label: "Move up", onClick: () => act({ t: "move", id: block.id, dir: "up" }) },
          { label: "Move down", onClick: () => act({ t: "move", id: block.id, dir: "down" }) },
          { label: "Exercise history", hidden: !online, onClick: () => { window.location.href = `/exercises/${block.exercise.id}`; } },
          { label: "Remove exercise", danger: true, onClick: () => act({ t: "delBlock", id: block.id }) },
        ]} />
      )}

      {setSheet && (
        <Sheet title={`Set ${labels[block.sets.indexOf(setSheet)]}`} onClose={() => setSetSheet(null)} actions={[
          ...(["warmup", "normal", "drop", "failure"] as SetKind[]).map(k => ({
            label: `${k === setSheet.kind ? "✓ " : ""}${{ warmup: "Warm-up set", normal: "Normal set", drop: "Drop set", failure: "Failure set" }[k]}`,
            onClick: () => patchSet(setSheet, { kind: k }),
          })),
          { label: "Delete set", danger: true, onClick: () => removeSet(setSheet) },
        ]} />
      )}

      {modal === "range" && <RangeModal block={block} onClose={() => setModal(null)} onSave={(lo, hi) => blockPatch({ repMin: lo, repMax: hi })} />}
      {modal === "rest" && <RestModal value={block.restS} onClose={() => setModal(null)} onSave={(v, def) => blockPatch({ restS: v, saveRestDefault: def })} />}
      {modal === "note" && <NoteModal value={block.stickyNote ?? ""} onClose={() => setModal(null)}
        onSave={note => act({ t: "note", exerciseId: block.exercise.id, note })} />}
      {modal === "swap" && alts && (
        <ExercisePicker title="Replace with…" multi={false} only={alts} onClose={() => setModal(null)}
          onPick={([id]) => { setModal(null); act({ t: "swap", id: block.id, exerciseId: id, sets: startingSets(readKit(), id) }); }} />
      )}
    </div>
  );
}

/** − / + buttons for the field being typed in. Pressing them keeps the keyboard up. */
function Stepper({ k, unit, value, onStep }: { k: keyof Draft; unit: string; value: string; onStep: (v: string) => void }) {
  const step = k === "r" ? 1 : k === "d" ? 5 : unit === "kg" ? 2.5 : 5;
  const what = k === "r" ? "rep" : k === "d" ? "sec" : unit;
  function bump(dir: 1 | -1) {
    if (k === "d") return onStep(fmtDuration(Math.max(0, (parseDuration(value) ?? 0) + dir * step)));
    const n = Math.max(0, (parseNum(value) ?? 0) + dir * step);
    onStep(String(k === "r" ? Math.round(n) : Math.round(n * 100) / 100));
  }
  // Stops the tap from taking focus away from the input (that would close the keyboard).
  const keep = (e: React.SyntheticEvent) => e.preventDefault();
  return (
    <div className="set-stepper">
      <button type="button" onMouseDown={keep} onPointerDown={keep} onClick={() => bump(-1)} aria-label={`Minus ${step} ${what}`}>− {step}</button>
      <span>{k === "r" ? "Reps" : k === "d" ? "Time" : `Weight (${unit})`}</span>
      <button type="button" onMouseDown={keep} onPointerDown={keep} onClick={() => bump(1)} aria-label={`Plus ${step} ${what}`}>+ {step}</button>
    </div>
  );
}

function RangeModal({ block, onClose, onSave }: { block: LiftBlockDTO; onClose: () => void; onSave: (lo: number | null, hi: number | null) => void }) {
  const [lo, setLo] = useState(String(block.repMin ?? block.suggestion?.repMin ?? 8));
  const [hi, setHi] = useState(String(block.repMax ?? block.suggestion?.repMax ?? 12));
  const presets: [number, number][] = [[3, 5], [5, 8], [6, 10], [8, 12], [10, 15], [12, 20]];
  return (
    <Modal title="Rep range" onClose={onClose} footer={
      <div className="flex gap-2">
        {block.repMin != null && <button className="btn-ghost" onClick={() => { onSave(null, null); onClose(); }}>Clear</button>}
        <button className="btn-primary" onClick={() => { onSave(parseNum(lo), parseNum(hi)); onClose(); }}>Save</button>
      </div>}>
      <p className="form-hint" style={{ marginBottom: 12 }}>When every working set hits the top of the range, AstroFit tells you to add weight next time.</p>
      <div className="chip-wrap" style={{ marginBottom: 14 }}>
        {presets.map(([a, b]) => <button key={a + "-" + b} className={`filter-chip ${lo === String(a) && hi === String(b) ? "active" : ""}`} onClick={() => { setLo(String(a)); setHi(String(b)); }}>{a}–{b}</button>)}
      </div>
      <div className="form-grid-2">
        <div className="form-group"><label className="form-label">Bottom</label><input className="form-input" inputMode="numeric" value={lo} onChange={e => setLo(e.target.value)} /></div>
        <div className="form-group"><label className="form-label">Top</label><input className="form-input" inputMode="numeric" value={hi} onChange={e => setHi(e.target.value)} /></div>
      </div>
    </Modal>
  );
}

export function RestModal({ value, onClose, onSave, showDefault = true }: { value: number | null; onClose: () => void; onSave: (v: number, asDefault: boolean) => void; showDefault?: boolean }) {
  const [v, setV] = useState(value ?? 90);
  const [def, setDef] = useState(true);
  const opts = [0, 30, 45, 60, 75, 90, 120, 150, 180, 240, 300];
  return (
    <Modal title="Rest timer" onClose={onClose} footer={<button className="btn-primary" onClick={() => { onSave(v, def); onClose(); }}>Save</button>}>
      <div className="chip-wrap">
        {opts.map(o => <button key={o} className={`filter-chip ${v === o ? "active" : ""}`} onClick={() => setV(o)}>{o === 0 ? "Off" : fmtDuration(o)}</button>)}
      </div>
      {showDefault && (
        <label className="check-row"><input type="checkbox" checked={def} onChange={e => setDef(e.target.checked)} /> Use this rest every time I do this exercise</label>
      )}
    </Modal>
  );
}

function NoteModal({ value, onClose, onSave }: { value: string; onClose: () => void; onSave: (note: string | null) => void }) {
  const [v, setV] = useState(value);
  return (
    <Modal title="Exercise note" onClose={onClose} footer={<button className="btn-primary" onClick={() => { onSave(v.trim() || null); onClose(); }}>Save</button>}>
      <p className="form-hint" style={{ marginBottom: 10 }}>Shows every time you do this exercise — seat height, grip, cues.</p>
      <textarea className="form-textarea" value={v} onChange={e => setV(e.target.value)} maxLength={500} autoFocus />
    </Modal>
  );
}

export { KIND_LABEL };
