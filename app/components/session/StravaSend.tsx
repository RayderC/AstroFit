"use client";

import { useState } from "react";
import { api, useApi } from "@/lib/client";

type Upload = { status: string; stravaId: number | null; error: string | null } | null;
type Info = { linked: boolean; canPush: boolean; upload: Upload };

/** "2026-12-05T18:30:00": the start time as this device's clock showed it, which Strava wants. */
function localIso(iso: string) {
  const d = new Date(iso); const p = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`;
}

/** The only way a workout reaches Strava is the person tapping Send. Nothing is sent automatically. */
function useStravaSend(sessionId: number, startedAt: string) {
  const { data, setData } = useApi<Info>(`/api/strava/push?sessionId=${sessionId}`);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  async function send() {
    setBusy(true); setErr("");
    try {
      const r = await api<{ upload: Upload }>("/api/strava/push", { body: { sessionId, startLocal: localIso(startedAt) } });
      setData(prev => prev && { ...prev, upload: r.upload });
    } catch (e) { setErr((e as Error).message); }
    finally { setBusy(false); }
  }
  return { info: data, busy, err, send };
}

export default function StravaSend({ sessionId, startedAt, source }: { sessionId: number; startedAt: string; source?: string }) {
  const { info, busy, err, send } = useStravaSend(sessionId, startedAt);
  if (!info?.linked || source === "strava" || source === "screenshot") return null;
  const u = info.upload;
  return (
    <div className="strava-send">
      {u?.status === "done" ? (
        <span>Sent to Strava. {u.stravaId && <a href={`https://www.strava.com/activities/${u.stravaId}`} target="_blank" rel="noopener noreferrer">View it ›</a>}</span>
      ) : u?.status === "pending" ? (
        <>
          <span className="text-muted">Strava is still processing it.</span>
          <button className="btn-ghost btn-sm" disabled={busy} onClick={send}>Check again</button>
        </>
      ) : info.canPush ? (
        <>
          <button className="btn-strava" disabled={busy} onClick={send}>{busy ? "Sending…" : u?.status === "error" ? "Try sending again" : "Send to Strava"}</button>
          <span className="text-muted">Only sent if you tap this.</span>
        </>
      ) : <span className="text-muted">Reconnect Strava in Settings to send workouts.</span>}
      {(err || (u?.status === "error" && u.error)) && <p className="form-error" style={{ margin: 0, width: "100%" }}>{err || u?.error}</p>}
    </div>
  );
}
