"use client";

import { useEffect, useState } from "react";
import { api, useApi } from "@/lib/client";

type Status = { available: boolean; linked: boolean; athlete: string | null; pull: boolean; canPush: boolean; lastSync: string | null };

/** Settings: link a Strava account. Activities come in by themselves; workouts only go out when you tap Send. */
export default function StravaCard() {
  const { data, setData } = useApi<Status>("/api/strava");
  const [msg, setMsg] = useState("");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    const q = new URLSearchParams(window.location.search);
    if (q.get("strava") === "connected") setMsg("Connected. Your last 30 days of activities are coming in now.");
    else if (q.get("strava_error")) setMsg(q.get("strava_error")!);
    if (q.has("strava") || q.has("strava_error")) window.history.replaceState(null, "", "/settings");
  }, []);

  async function run(fn: () => Promise<Status & { imported?: number }>, done?: (r: Status & { imported?: number }) => string) {
    setBusy(true); setMsg("");
    try { const r = await fn(); setData(r); if (done) setMsg(done(r)); }
    catch (e) { setMsg((e as Error).message); }
    finally { setBusy(false); }
  }

  if (!data) return null;
  return (
    <div className="card section">
      <div className="card-title" style={{ marginBottom: 6 }}>Strava</div>
      {!data.available ? (
        <p className="settings-hint">Not set up on this server yet. An admin can turn it on from the Admin page.</p>
      ) : !data.linked ? (
        <div className="settings-row">
          <div><div className="settings-label">Link your Strava account</div><div className="settings-hint">Runs, rides and other activities come in automatically. You choose which workouts to send back.</div></div>
          <a className="btn-strava" href="/api/strava/connect">Connect with Strava</a>
        </div>
      ) : (
        <>
          <div className="settings-row">
            <div>
              <div className="settings-label">Connected{data.athlete ? ` as ${data.athlete}` : ""}</div>
              <div className="settings-hint">{data.lastSync ? `Last checked ${new Date(data.lastSync).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" })}` : "Checking for activities…"}</div>
            </div>
            <button className="btn-secondary btn-sm" disabled={busy} onClick={() => run(() => api("/api/strava", { body: { action: "sync" } }),
              r => r.imported ? `Brought in ${r.imported} new ${r.imported === 1 ? "activity" : "activities"}.` : "Nothing new.")}>Sync now</button>
          </div>
          <div className="settings-row">
            <div><div className="settings-label">Import my Strava activities</div><div className="settings-hint">New runs, rides, swims and so on show up in History on their own. Weight training is left out, since you log that here.</div></div>
            <div className="seg">
              <button className={data.pull ? "on" : ""} disabled={busy} onClick={() => run(() => api("/api/strava", { method: "PATCH", body: { pull: true } }))}>On</button>
              <button className={!data.pull ? "on" : ""} disabled={busy} onClick={() => run(() => api("/api/strava", { method: "PATCH", body: { pull: false } }))}>Off</button>
            </div>
          </div>
          <div className="settings-row">
            <div><div className="settings-label">Sending workouts</div><div className="settings-hint">
              {data.canPush ? "Nothing is sent unless you ask. Finish a workout and tap Send to Strava, or open any past workout and send it from there."
                : "Strava didn't give permission to add activities. Disconnect and connect again, leaving every box ticked."}
            </div></div>
          </div>
          <div className="settings-row">
            <div />
            <button className="btn-ghost btn-sm" disabled={busy} onClick={() => {
              if (confirm("Disconnect Strava? Workouts already imported stay here.")) run(() => api("/api/strava", { method: "DELETE" }), () => "Disconnected.");
            }}>Disconnect</button>
          </div>
        </>
      )}
      {msg && <p className="settings-hint" role="status">{msg}</p>}
    </div>
  );
}
