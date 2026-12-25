"use client";

import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";
import Icon from "./Icon";
import { useMe } from "./MeContext";
import Modal from "./Modal";
import { api, localDay, parseNum, useApi } from "@/lib/client";
import { fmtDistance, fmtDuration, parseDuration, toM } from "@/lib/units";
import type { ActivityDTO, CardioDTO, ScreenshotRun } from "@/lib/types";

const FT_PER_M = 3.28084;
const MAX_SIDE = 2400;

/** Shrinks a phone screenshot and turns it into a JPEG, which keeps the upload small and the text readable. */
async function shrink(file: Blob): Promise<Blob> {
  const url = URL.createObjectURL(file);
  try {
    const img = new Image();
    img.src = url;
    await img.decode();
    const k = Math.min(1, MAX_SIDE / Math.max(img.naturalWidth, img.naturalHeight));
    const canvas = document.createElement("canvas");
    canvas.width = Math.round(img.naturalWidth * k);
    canvas.height = Math.round(img.naturalHeight * k);
    const g = canvas.getContext("2d")!;
    g.fillStyle = "#000"; // Strava's share stickers are white text on a clear background
    g.fillRect(0, 0, canvas.width, canvas.height);
    g.drawImage(img, 0, 0, canvas.width, canvas.height);
    const out = await new Promise<Blob | null>(r => canvas.toBlob(r, "image/jpeg", 0.9));
    if (!out) throw new Error();
    return out;
  } catch { throw new Error("That picture couldn't be opened."); }
  finally { URL.revokeObjectURL(url); }
}

type Fields = { name: string; activity: string; when: string; time: string; dist: string; hr: string; elev: string; cal: string };

/**
 * Paste or pick a screenshot, check what was read, then save it.
 * With `onFill` it hands the numbers to a cardio block that's already open; otherwise it saves a new workout.
 */
export default function ScreenshotImport({ onClose, onSaved, onFill, hasDistance = true }: {
  onClose: () => void;
  onSaved?: (sessionId: number) => void;
  onFill?: (v: Partial<CardioDTO>) => void;
  hasDistance?: boolean;
}) {
  const { me } = useMe();
  const du = me.distanceUnit;
  const { data: status } = useApi<{ enabled: boolean }>("/api/import/screenshot");
  const { data: activities } = useApi<ActivityDTO[]>(onFill ? null : "/api/activity-types");
  const input = useRef<HTMLInputElement>(null);
  const reading = useRef(false);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const [run, setRun] = useState<ScreenshotRun | null>(null);
  const [f, setF] = useState<Fields | null>(null);
  const [initial, setInitial] = useState<Fields | null>(null);

  const read = useCallback(async (file: Blob) => {
    if (reading.current) return;
    reading.current = true;
    setBusy(true); setErr("");
    try {
      const pic = await shrink(file);
      const res = await fetch(`/api/import/screenshot?today=${localDay()}`, { method: "POST", headers: { "content-type": pic.type }, body: pic });
      const r = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(r.message || `Error ${res.status}`);
      const v = r as ScreenshotRun;
      const fields: Fields = {
        name: v.name, activity: v.activity,
        when: v.date ? `${v.date}T${v.time ?? "12:00"}` : "",
        time: fmtDuration(v.movingS), dist: fmtDistance(v.distanceM, du),
        hr: v.avgHr != null ? String(Math.round(v.avgHr)) : "",
        elev: v.elevationM != null ? String(Math.round(du === "mi" ? v.elevationM * FT_PER_M : v.elevationM)) : "",
        cal: v.calories != null ? String(Math.round(v.calories)) : "",
      };
      setRun(v); setF(fields); setInitial(fields);
    } catch (e) { setErr((e as Error).message); }
    finally { reading.current = false; setBusy(false); }
  }, [du]);

  // Ctrl+V / ⌘V anywhere while the picture is still being asked for.
  const waiting = !f && !!status?.enabled;
  useEffect(() => {
    if (!waiting) return;
    const onPaste = (e: ClipboardEvent) => {
      const file = Array.from(e.clipboardData?.files ?? []).find(x => x.type.startsWith("image/"));
      if (file) { e.preventDefault(); read(file); }
      else setErr("There's no picture on the clipboard. Copy the screenshot first.");
    };
    document.addEventListener("paste", onPaste);
    return () => document.removeEventListener("paste", onPaste);
  }, [waiting, read]);

  /** The button, for phones. The browser asks before it hands the clipboard over. */
  async function paste() {
    setErr("");
    try {
      for (const item of await navigator.clipboard.read()) {
        const type = item.types.find(t => t.startsWith("image/"));
        if (type) return await read(await item.getType(type));
      }
      setErr("There's no picture on the clipboard. Copy the screenshot first.");
    } catch { setErr("The browser didn't allow pasting. Use Choose a picture instead."); }
  }

  async function save() {
    if (!f || !run || !initial) return;
    setErr("");
    const movingS = parseDuration(f.time);
    if (!movingS) return setErr("Enter a time like 32:10");
    const dist = parseNum(f.dist), elev = parseNum(f.elev);
    // An untouched box keeps the exact number from the screenshot, not the rounded one shown here.
    const distanceM = f.dist === initial.dist ? run.distanceM : dist != null ? toM(dist, du) : null;
    const elevationM = f.elev === initial.elev ? run.elevationM : elev != null ? (du === "mi" ? elev / FT_PER_M : elev) : null;
    const avgHr = parseNum(f.hr), calories = parseNum(f.cal);
    if ([distanceM, elevationM, avgHr, calories].some(n => n != null && n < 0)) return setErr("Values can't be negative");
    if (onFill) {
      // Leave out what's empty, so it doesn't wipe something already typed on the card.
      const v: Partial<CardioDTO> = { durationS: movingS };
      if (hasDistance && distanceM != null) v.distanceM = distanceM;
      if (hasDistance && elevationM != null) v.elevationM = elevationM;
      if (avgHr != null) v.avgHr = avgHr;
      if (calories != null) v.calories = calories;
      return onFill(v);
    }
    const start = new Date(f.when);
    if (!f.when || !Number.isFinite(start.getTime())) return setErr("Enter when the run started");
    if (start.getTime() > Date.now()) return setErr("That start time is in the future");
    setBusy(true);
    try {
      const r = await api<{ imported: boolean; reason?: string; sessionId?: number }>("/api/import/activity", { body: { screenshot: true, summary: {
        start: start.toISOString(), elapsedS: Math.max(run.elapsedS ?? 0, movingS), movingS, distanceM, elevationM, avgHr, calories,
        type: f.activity, name: f.name.trim() || null,
      } } });
      if (r.imported && r.sessionId) return onSaved?.(r.sessionId);
      setErr(r.reason === "duplicate" ? "You already have a cardio workout that started at this time, so this wasn't saved."
        : r.reason === "strength" ? "That's a lifting workout. Only cardio can be imported this way." : "There's nothing to save. Check the time.");
    } catch (e) { setErr((e as Error).message); }
    setBusy(false);
  }

  const set = (k: keyof Fields) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) => setF(x => x && { ...x, [k]: e.target.value });
  const names = [...new Set([...(f ? [f.activity] : []), ...(activities ?? []).map(a => a.name)])];
  const canPaste = typeof navigator !== "undefined" && !!navigator.clipboard?.read;

  return (
    <Modal title={f ? "Check the numbers" : "Run from a screenshot"} onClose={onClose} footer={f ? <>
      <button className="btn-ghost" disabled={busy} onClick={() => { setF(null); setRun(null); setErr(""); }}>Different picture</button>
      <button className="btn-primary" disabled={busy} onClick={save}>{onFill ? "Fill in" : "Save run"}</button>
    </> : undefined}>
      <div className="form-stack">
        {err && <p className="form-error" role="alert">{err}</p>}
        {!f && status && !status.enabled && (
          <p className="settings-hint">Reading screenshots needs a free Google Gemini key. {me.isAdmin
            ? <><Link href="/admin" className="text-cyan">Add one on the Admin page</Link>. There&apos;s a step-by-step guide.</>
            : "Ask an admin to add one."}</p>
        )}
        {waiting && (busy ? <p className="settings-hint" role="status">Reading your screenshot…</p> : <>
          <div className="flex gap-2" style={{ flexWrap: "wrap" }}>
            {canPaste && <button className="btn-primary" onClick={paste}><Icon name="note" size={16} /> Paste</button>}
            <button className={canPaste ? "btn-secondary" : "btn-primary"} onClick={() => input.current?.click()}><Icon name="upload" size={16} /> Choose a picture</button>
          </div>
          <p className="form-hint">On a computer you can also press Ctrl+V. Use a screenshot that shows the distance, time and date.</p>
          <p className="form-hint">The picture is sent to Google Gemini to read, including any name or map in it. AstroFit doesn&apos;t keep it.</p>
        </>)}
        <input ref={input} type="file" accept="image/*" hidden aria-label="Screenshot" onChange={e => { const x = e.target.files?.[0]; e.target.value = ""; if (x) read(x); }} />

        {f && run && <>
          {run.mismatch && <p className="form-error">The distance, time and pace don&apos;t add up, so one may be misread. Check them against your screenshot.</p>}
          {!onFill && <>
            <div className="form-group"><label className="form-label" htmlFor="shot-name">Name</label>
              <input id="shot-name" className="form-input" value={f.name} maxLength={100} onChange={set("name")} placeholder="Named by time of day if empty" /></div>
            <div className="form-group"><label className="form-label" htmlFor="shot-activity">Activity</label>
              <select id="shot-activity" className="form-select" value={f.activity} onChange={set("activity")}>{names.map(n => <option key={n}>{n}</option>)}</select></div>
            <div className="form-group"><label className="form-label" htmlFor="shot-when">Started at</label>
              <input id="shot-when" type="datetime-local" className="form-input" value={f.when} onChange={set("when")} />
              {!run.date ? <p className="form-hint">The screenshot didn&apos;t show a date. Enter it here.</p>
                : !run.time && <p className="form-hint">The screenshot didn&apos;t show a start time, so this says noon. Change it if you know it.</p>}</div>
          </>}
          <div className="form-grid-2">
            <div className="form-group"><label className="form-label" htmlFor="shot-time">Time (mm:ss or h:mm:ss)</label>
              <input id="shot-time" className="form-input" value={f.time} onChange={set("time")} placeholder="32:10" /></div>
            {hasDistance && <div className="form-group"><label className="form-label" htmlFor="shot-dist">Distance ({du})</label>
              <input id="shot-dist" className="form-input" inputMode="decimal" value={f.dist} onChange={set("dist")} /></div>}
            <div className="form-group"><label className="form-label" htmlFor="shot-hr">Avg HR</label>
              <input id="shot-hr" className="form-input" inputMode="numeric" value={f.hr} onChange={set("hr")} /></div>
            {hasDistance && <div className="form-group"><label className="form-label" htmlFor="shot-elev">Elevation ({du === "mi" ? "ft" : "m"})</label>
              <input id="shot-elev" className="form-input" inputMode="numeric" value={f.elev} onChange={set("elev")} /></div>}
            <div className="form-group"><label className="form-label" htmlFor="shot-cal">Calories</label>
              <input id="shot-cal" className="form-input" inputMode="numeric" value={f.cal} onChange={set("cal")} /></div>
          </div>
        </>}
      </div>
    </Modal>
  );
}
