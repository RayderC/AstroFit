"use client";

import { useEffect, useRef, useState } from "react";
import Icon from "@/app/components/Icon";
import { Sheet } from "@/app/components/Modal";
import ScreenshotImport from "@/app/components/ScreenshotImport";
import { useMe } from "@/app/components/MeContext";
import GpsTracker, { savedTrack } from "./GpsTracker";
import RouteSvg from "./RouteSvg";
import { showsSpeed, splitsFromRoute } from "@/lib/geo";
import { api, fmtDate, parseNum } from "@/lib/client";
import { fmtDistance, fmtDuration, fmtPace, M_PER_MI, paceSecPer, toM } from "@/lib/units";
import type { CardioBlockDTO, CardioDTO, SessionDTO } from "@/lib/types";

const FT_PER_M = 3.28084;

/** A running stopwatch is kept in the browser, so a reload or a locked phone doesn't lose it. */
type Watch = { startedAt: number; baseS: number };
const WATCH_KEY = (id: number) => `astrofit-cardio-timer-${id}`;
function loadWatch(id: number): Watch | null {
  try { return JSON.parse(localStorage.getItem(WATCH_KEY(id)) ?? "null"); } catch { return null; }
}
function storeWatch(id: number, w: Watch | null) {
  try { if (w) localStorage.setItem(WATCH_KEY(id), JSON.stringify(w)); else localStorage.removeItem(WATCH_KEY(id)); } catch { /* storage unavailable */ }
}
const watchSecs = (w: Watch) => w.baseS + Math.floor((Date.now() - w.startedAt) / 1000);

export default function CardioCard({ block, finished, onSession, onChange }: {
  block: CardioBlockDTO;
  finished: boolean;
  onSession: (s: SessionDTO) => void;
  onChange: (blockId: number, c: CardioDTO) => void;
}) {
  const { me } = useMe();
  const du = me.distanceUnit;
  const elevUnit = du === "mi" ? "ft" : "m";
  const c = block.cardio;
  const [f, setF] = useState({ min: "", sec: "", dist: "", hr: "", elev: "", cal: "" });
  const [watch, setWatch] = useState<Watch | null>(null);
  const [, tick] = useState(0);
  const lastSaved = useRef(0);
  const [menu, setMenu] = useState(false);
  const [gps, setGps] = useState(false);
  const [shot, setShot] = useState(false);
  const [err, setErr] = useState("");
  const [unfinished, setUnfinished] = useState(false);
  const speedMode = showsSpeed(block.activity.icon);
  const speedUnit = du === "mi" ? "mph" : "km/h";
  const speedOf = (secPerUnit: number | null) => (secPerUnit ? (Math.round((3600 / secPerUnit) * 10) / 10).toFixed(1) : "–");

  // A track still running when the page reloaded goes straight back to the tracker.
  useEffect(() => {
    if (finished || c.done) return;
    const s = savedTrack(block.id);
    if (s) { setUnfinished(true); setGps(true); }
  }, [block.id, finished, c.done]);

  useEffect(() => {
    if (finished || c.done) return;
    const w = loadWatch(block.id);
    if (w) setWatch(w);
  }, [block.id, finished, c.done]);

  // Tick the stopwatch, and save the time every 30 seconds so finishing the workout never loses it.
  useEffect(() => {
    if (!watch) return;
    const t = setInterval(() => {
      tick(n => n + 1);
      const secs = watchSecs(watch);
      // Only the time: the other fields in this closure may be stale.
      if (secs - lastSaved.current >= 30) { lastSaved.current = secs; api(`/api/blocks/${block.id}/cardio`, { method: "PATCH", body: { durationS: secs } }).catch(() => {}); }
    }, 1000);
    return () => clearInterval(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [watch]);

  useEffect(() => {
    setF({
      min: c.durationS != null ? String(Math.floor(c.durationS / 60)) : "",
      sec: c.durationS != null ? String(Math.round(c.durationS % 60)) : "",
      dist: c.distanceM != null ? fmtDistance(c.distanceM, du) : "",
      hr: c.avgHr != null ? String(c.avgHr) : "",
      elev: c.elevationM != null ? String(Math.round(du === "mi" ? c.elevationM * FT_PER_M : c.elevationM)) : "",
      cal: c.calories != null ? String(c.calories) : "",
    });
  }, [c.durationS, c.distanceM, c.avgHr, c.elevationM, c.calories, du]);

  function parsed(): Partial<CardioDTO> {
    const dist = parseNum(f.dist);
    const elev = parseNum(f.elev);
    const min = parseNum(f.min), sec = parseNum(f.sec);
    return {
      durationS: min == null && sec == null ? null : Math.round((min ?? 0) * 60 + (sec ?? 0)) || null,
      distanceM: dist != null ? toM(dist, du) : null,
      avgHr: parseNum(f.hr),
      elevationM: elev != null ? (du === "mi" ? elev / FT_PER_M : elev) : null,
      calories: parseNum(f.cal),
    };
  }

  async function save(extra: Partial<CardioDTO> = {}) {
    setErr("");
    const body = { ...parsed(), ...extra };
    onChange(block.id, { ...c, ...body });
    try { await api(`/api/blocks/${block.id}/cardio`, { method: "PATCH", body }); }
    catch (e) { setErr((e as Error).message); }
  }

  function startWatch() {
    const w = { startedAt: Date.now(), baseS: parsed().durationS ?? 0 };
    lastSaved.current = w.baseS;
    storeWatch(block.id, w);
    setWatch(w);
  }

  /** Stops the stopwatch and returns the time it reached. */
  function stopWatch(): number | null {
    if (!watch) return null;
    const secs = watchSecs(watch);
    storeWatch(block.id, null);
    setWatch(null);
    setF(x => ({ ...x, min: String(Math.floor(secs / 60)), sec: String(secs % 60) }));
    return secs;
  }

  function resetWatch() {
    if (!confirm("Reset the time to zero?")) return;
    storeWatch(block.id, null);
    setWatch(null);
    setF(x => ({ ...x, min: "", sec: "" }));
    save({ durationS: null });
  }

  async function toggleDone() {
    if (c.done) return save({ done: false });
    const running = stopWatch();
    if (running) return save({ durationS: running, done: true });
    const p = parsed();
    if (!p.durationS) return setErr("Enter how long you went, or use the timer");
    save({ done: true });
  }

  const pace = paceSecPer(c.distanceM, c.durationS, du);
  const splits = c.route && c.route.length > 1 ? splitsFromRoute(c.route, du === "mi" ? M_PER_MI : 1000) : [];
  const set = (k: keyof typeof f) => (e: React.ChangeEvent<HTMLInputElement>) => setF(x => ({ ...x, [k]: e.target.value }));

  return (
    <div className={`lift-card cardio-card ${c.done ? "is-done" : ""}`}>
      <div className="lift-head">
        <span className="lift-name"><Icon name="run" size={16} /> {block.activity.name}</span>
        <button className="icon-btn" onClick={() => setMenu(true)} aria-label="Cardio options"><Icon name="more" /></button>
      </div>
      {block.previous && (
        <div className="cardio-prev">
          Last time ({fmtDate(block.previous.date, { month: "short", day: "numeric" })}): {fmtDuration(block.previous.durationS, { long: true })}
          {block.previous.distanceM ? ` · ${fmtDistance(block.previous.distanceM, du)} ${du} · ${fmtPace(paceSecPer(block.previous.distanceM, block.previous.durationS, du), du)}` : ""}
        </div>
      )}
      {err && <p className="form-error">{err}</p>}
      <div className="cardio-time">
        <span className="form-label">Time</span>
        <div className="cardio-time-row">
          {watch ? (
            <div className="cardio-clock" role="timer" aria-live="off">{fmtDuration(watchSecs(watch))}</div>
          ) : (<>
            <label className="unit-input"><input className="set-input" inputMode="numeric" value={f.min} placeholder="0" aria-label="Minutes"
              onChange={e => setF(x => ({ ...x, min: e.target.value.replace(/\D/g, "") }))} onBlur={() => save()} /><span>min</span></label>
            <label className="unit-input"><input className="set-input" inputMode="numeric" value={f.sec} placeholder="0" aria-label="Seconds"
              onChange={e => setF(x => ({ ...x, sec: e.target.value.replace(/\D/g, "").slice(0, 2) }))} onBlur={() => save()} /><span>sec</span></label>
          </>)}
          {!finished && !c.done && (watch
            ? <button className="btn-secondary btn-sm timer-btn" onClick={() => { const s = stopWatch(); if (s != null) save({ durationS: s }); }}><Icon name="pause" size={14} /> Pause</button>
            : <button className="btn-primary btn-sm timer-btn" onClick={startWatch}><Icon name="play" size={14} /> {c.durationS ? "Resume" : "Start timer"}</button>)}
          {!finished && !c.done && !watch && !!c.durationS && <button className="btn-ghost btn-sm" onClick={resetWatch}>Reset</button>}
        </div>
      </div>
      <div className="cardio-grid">
        {block.activity.hasDistance && <label><span className="form-label">Distance ({du})</span>
          <input className="set-input" inputMode="decimal" value={f.dist} onChange={set("dist")} onBlur={() => save()} /></label>}
        <label><span className="form-label">Avg HR</span>
          <input className="set-input" inputMode="numeric" value={f.hr} onChange={set("hr")} onBlur={() => save()} /></label>
        {block.activity.hasDistance && <label><span className="form-label">Elev ({elevUnit})</span>
          <input className="set-input" inputMode="numeric" value={f.elev} onChange={set("elev")} onBlur={() => save()} /></label>}
        <label><span className="form-label">Cal</span>
          <input className="set-input" inputMode="numeric" value={f.cal} onChange={set("cal")} onBlur={() => save()} /></label>
        <button className={`set-check big ${c.done ? "on" : ""}`} onClick={toggleDone} aria-label="Complete cardio"><Icon name="check" size={18} /></button>
      </div>
      {pace && block.activity.hasDistance && <div className="cardio-pace">{speedMode ? `Avg speed ${speedOf(pace)} ${speedUnit}` : `Pace ${fmtPace(pace, du)}`}</div>}
      {c.route && c.route.length > 1 && (
        <div className="cardio-route">
          <RouteSvg route={c.route} />
          {splits.length > 0 && (
            <div className="gps-splits">{splits.map(s => <div key={s.n}><span>{du} {s.n}</span><b>{speedMode ? `${speedOf(s.seconds)} ${speedUnit}` : fmtDuration(s.seconds)}</b></div>)}</div>
          )}
        </div>
      )}
      {!finished && block.activity.hasDistance && !c.done && (
        <button className="add-set-btn" onClick={() => setGps(true)}><Icon name="gps" size={14} /> {unfinished ? "Back to GPS tracking" : "Track with GPS"}</button>
      )}
      {!finished && !c.done && (
        <button className="add-set-btn" onClick={() => setShot(true)}><Icon name="camera" size={14} /> Fill in from a screenshot</button>
      )}

      {menu && <Sheet title={block.activity.name} onClose={() => setMenu(false)} actions={[
        { label: "Move up", onClick: async () => onSession(await api(`/api/blocks/${block.id}`, { method: "PATCH", body: { move: "up" } })) },
        { label: "Move down", onClick: async () => onSession(await api(`/api/blocks/${block.id}`, { method: "PATCH", body: { move: "down" } })) },
        { label: "Fill in from a screenshot", onClick: () => setShot(true) },
        { label: "Clear GPS route", hidden: !c.route, onClick: () => save({ route: null }) },
        { label: "Remove", danger: true, onClick: async () => onSession(await api(`/api/blocks/${block.id}`, { method: "DELETE" })) },
      ]} />}

      {shot && <ScreenshotImport hasDistance={block.activity.hasDistance} onClose={() => setShot(false)} onFill={async v => {
        setShot(false);
        storeWatch(block.id, null);
        setWatch(null);
        await save({ ...v, done: true });
      }} />}

      {gps && <GpsTracker blockId={block.id} title={block.activity.name} icon={block.activity.icon} onCancel={() => { setGps(false); setUnfinished(false); }} onFinish={async r => {
        setGps(false);
        setUnfinished(false);
        await save({ durationS: r.durationS, distanceM: r.distanceM, elevationM: r.elevationM, route: r.route.length > 1 ? r.route : null, done: true });
      }} />}
    </div>
  );
}
