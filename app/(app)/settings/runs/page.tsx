"use client";

import Link from "next/link";
import { useRef, useState } from "react";
import { Unzip, UnzipInflate } from "fflate";
import Icon from "@/app/components/Icon";
import ScreenshotImport from "@/app/components/ScreenshotImport";
import { api, useApi } from "@/lib/client";
import { detectDelimiter, parseCsv } from "@/lib/strong";

type Job = { label: string; file?: { name: string; data: Uint8Array | Blob }; params: Record<string, string>; summary?: Record<string, unknown> };
type Progress = { done: number; total: number; imported: number; duplicate: number; skipped: number; failed: string[] };
type KeyStatus = { exists: boolean; createdAt: string | null; lastUsed: string | null; key?: string };

const ACTIVITY_FILE = /\.(gpx|tcx|fit)(\.gz)?$/i;

/** "Dec 5, 2026, 6:30:00 PM" in UTC, as Strava's archive writes it. */
function stravaDate(s: string): string | null {
  const m = s.match(/^(\w{3})\w*\.? (\d{1,2}), (\d{4}),? (\d{1,2}):(\d\d):(\d\d) ?([AP]M)?/i);
  if (m) {
    const mon = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"].indexOf(m[1].toLowerCase());
    let h = Number(m[4]);
    const ap = m[7]?.toUpperCase();
    if (ap === "PM" && h < 12) h += 12;
    if (ap === "AM" && h === 12) h = 0;
    if (mon >= 0) return new Date(Date.UTC(Number(m[3]), mon, Number(m[2]), h, Number(m[5]), Number(m[6]))).toISOString();
  }
  const t = Date.parse(s + " UTC");
  return Number.isFinite(t) ? new Date(t).toISOString() : null;
}

/** Pulls activities.csv and the activity files out of a Strava archive, without loading the photos too. */
async function readArchive(zip: File, onStatus: (s: string) => void) {
  const files = new Map<string, Uint8Array>();
  let csv = "";
  const unzip = new Unzip(f => {
    const name = f.name.replace(/^.*?(activities\.csv|activities\/)/, "$1");
    if (name !== "activities.csv" && !(name.startsWith("activities/") && ACTIVITY_FILE.test(name))) return;
    const parts: Uint8Array[] = [];
    f.ondata = (err, chunk, final) => {
      if (err) return;
      parts.push(chunk);
      if (!final) return;
      const all = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
      let o = 0; for (const p of parts) { all.set(p, o); o += p.length; }
      if (name === "activities.csv") csv = new TextDecoder().decode(all); else files.set(name, all);
    };
    f.start();
  });
  unzip.register(UnzipInflate);
  const reader = zip.stream().getReader();
  let read = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) { unzip.push(new Uint8Array(0), true); break; }
    unzip.push(value);
    read += value.length;
    onStatus(`Opening the archive… ${Math.round((read / zip.size) * 100)}%`);
  }
  return { csv, files };
}

function jobsFromArchive(csv: string, files: Map<string, Uint8Array>): Job[] {
  if (!csv) {
    // No list (an odd zip): just send the files themselves.
    return [...files].map(([name, data]) => ({ label: name, file: { name, data }, params: {} }));
  }
  const rows = parseCsv(csv, detectDelimiter(csv));
  const head = rows[0].map(h => h.trim());
  const first = (n: string) => head.indexOf(n);
  const last = (n: string) => head.lastIndexOf(n);
  const col = { id: first("Activity ID"), date: first("Activity Date"), name: first("Activity Name"), type: first("Activity Type"),
    desc: first("Activity Description"), elapsed: first("Elapsed Time"), moving: first("Moving Time"), file: first("Filename"),
    dist: last("Distance"), dist1: first("Distance"), elev: first("Elevation Gain"), hr: first("Average Heart Rate"), cal: first("Calories") };
  const jobs: Job[] = [];
  for (const r of rows.slice(1)) {
    const v = (i: number) => (i >= 0 ? (r[i] ?? "").trim() : "");
    const id = v(col.id).replace(/\D/g, "");
    if (!id) continue;
    const params: Record<string, string> = { stravaId: id, name: v(col.name), type: v(col.type) };
    if (v(col.desc)) params.notes = v(col.desc);
    const data = files.get(v(col.file));
    if (data) { jobs.push({ label: v(col.name) || id, file: { name: v(col.file), data }, params }); continue; }
    // A manual entry, or a file Strava didn't keep: use the numbers from the list.
    const start = stravaDate(v(col.date));
    // Two "Distance" columns: the later one is meters. With only one, it's km.
    const dist = Number(v(col.dist)) * (col.dist !== col.dist1 ? 1 : 1000);
    if (!start) continue;
    jobs.push({ label: v(col.name) || id, params: { stravaId: id }, summary: {
      start, elapsedS: Number(v(col.elapsed)), movingS: Number(v(col.moving)) || null, distanceM: dist || null,
      elevationM: Number(v(col.elev)) || null, avgHr: Number(v(col.hr)) || null, calories: Number(v(col.cal)) || null,
      type: v(col.type), name: v(col.name),
    } });
  }
  return jobs;
}

async function send(job: Job): Promise<{ imported: boolean; reason?: string }> {
  const qs = new URLSearchParams({ ...job.params, ...(job.file ? { file: job.file.name } : {}) });
  for (let attempt = 0; ; attempt++) {
    const res = await fetch(`/api/import/activity?${qs}`, job.file
      ? { method: "POST", headers: { "X-Time-Zone": Intl.DateTimeFormat().resolvedOptions().timeZone ?? "", "content-type": "application/octet-stream" }, body: job.file.data as BodyInit }
      : { method: "POST", headers: { "X-Time-Zone": Intl.DateTimeFormat().resolvedOptions().timeZone ?? "", "content-type": "application/json" }, body: JSON.stringify({ summary: job.summary }) });
    if (res.status === 429 && attempt < 5) { await new Promise(r => setTimeout(r, 5000)); continue; }
    const j = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(j.message || `Error ${res.status}`);
    return j;
  }
}

export default function RunsImportPage() {
  const input = useRef<HTMLInputElement>(null);
  const [status, setStatus] = useState("");
  const [p, setP] = useState<Progress | null>(null);
  const [busy, setBusy] = useState(false);
  const [shot, setShot] = useState(false);
  const [savedId, setSavedId] = useState<number | null>(null);
  const [guide, setGuide] = useState<"" | "strava" | "hae">("");
  const { data: key, setData: setKey } = useApi<KeyStatus>("/api/import/key");
  const origin = typeof window !== "undefined" ? window.location.origin : "";
  const endpoint = `${origin}/api/ingest/health`;

  async function importFiles(list: FileList) {
    setBusy(true); setP(null); setStatus("");
    try {
      let jobs: Job[] = [];
      for (const f of Array.from(list)) {
        if (/\.zip$/i.test(f.name)) {
          const { csv, files } = await readArchive(f, setStatus);
          jobs = jobs.concat(jobsFromArchive(csv, files));
        } else if (ACTIVITY_FILE.test(f.name)) {
          jobs.push({ label: f.name, file: { name: f.name, data: f }, params: {} });
        }
      }
      if (!jobs.length) { setStatus("No runs found. Pick a Strava archive (.zip) or GPX, TCX or FIT files."); return; }
      setStatus("");
      const prog: Progress = { done: 0, total: jobs.length, imported: 0, duplicate: 0, skipped: 0, failed: [] };
      setP({ ...prog });
      let next = 0;
      await Promise.all(Array.from({ length: 3 }, async () => {
        while (next < jobs.length) {
          const job = jobs[next++];
          try {
            const r = await send(job);
            if (r.imported) prog.imported++; else if (r.reason === "duplicate") prog.duplicate++; else prog.skipped++;
          } catch (e) { prog.failed.push(`${job.label}: ${(e as Error).message}`); }
          prog.done++;
          setP({ ...prog, failed: [...prog.failed] });
        }
      }));
    } catch (e) { setStatus((e as Error).message); }
    finally { setBusy(false); if (input.current) input.current.value = ""; }
  }

  async function makeKey() {
    if (key?.exists && !confirm("Make a new key? Anything using the old one stops working until you paste the new one in.")) return;
    setKey(await api<KeyStatus>("/api/import/key", { method: "POST" }));
    setGuide("hae");
  }

  const copy = (t: string) => navigator.clipboard?.writeText(t);
  const Toggle = ({ id, children }: { id: typeof guide; children: React.ReactNode }) => (
    <button type="button" className={`guide-toggle${guide === id ? " open" : ""}`} aria-expanded={guide === id} onClick={() => setGuide(guide === id ? "" : id)}>
      <span aria-hidden="true">▶</span> {children}
    </button>
  );

  return (
    <div className="page page-narrow">
      <div className="dash-header"><div>
        <Link href="/settings" className="view-all-link"><Icon name="back" size={14} /> Settings</Link>
        <h1 className="dash-title">Import runs</h1>
        <p className="dash-subtitle">Bring in runs, rides and walks you record in Strava or on your phone</p>
      </div></div>

      <div className="card section">
        <div className="card-title" style={{ marginBottom: 6 }}>From a screenshot</div>
        <div className="settings-row">
          <div><div className="settings-label">Strava screenshot</div><div className="settings-hint">Paste or pick a screenshot of one run. You check the numbers before it saves. There&apos;s no map or splits this way: use a file for those.</div></div>
          <button className="btn-primary btn-sm" style={{ flexShrink: 0 }} onClick={() => { setSavedId(null); setShot(true); }}><Icon name="camera" size={14} /> Add</button>
        </div>
        {savedId != null && <p className="settings-hint" role="status">Saved. <Link href={`/session/${savedId}`} className="text-cyan">See the run</Link></p>}
      </div>

      <div className="card section">
        <div className="card-title" style={{ marginBottom: 6 }}>From a file</div>
        <div className="settings-row">
          <div><div className="settings-label">Strava archive or activity files</div><div className="settings-hint">Free. A Strava archive (.zip), or GPX, TCX or FIT files. Runs already here are skipped, so you can import your whole archive again once a month and only the new runs come in.</div></div>
          <button className="btn-primary btn-sm" style={{ flexShrink: 0 }} disabled={busy} onClick={() => input.current?.click()}><Icon name="upload" size={14} /> Choose</button>
          <input ref={input} type="file" multiple hidden accept=".zip,.gpx,.tcx,.fit,.gz" onChange={e => e.target.files?.length && importFiles(e.target.files)} />
        </div>
        {status && <p className="settings-hint" role="status">{status}</p>}
        {p && (
          <div className="form-stack" style={{ marginTop: 8 }} role="status">
            <div className="balance-track"><span className="balance-fill" style={{ width: `${(p.done / p.total) * 100}%` }} /></div>
            <p className="settings-hint" style={{ margin: 0 }}>
              {p.done < p.total ? `Importing ${p.done} of ${p.total}…` : "Done."} {p.imported} new
              {p.duplicate ? ` · ${p.duplicate} already here` : ""}{p.skipped ? ` · ${p.skipped} skipped (lifting or empty)` : ""}{p.failed.length ? ` · ${p.failed.length} couldn't be read` : ""}
            </p>
            {p.failed.length > 0 && p.done === p.total && <ul className="settings-hint" style={{ margin: 0 }}>{p.failed.slice(0, 5).map(f => <li key={f}>{f}</li>)}</ul>}
          </div>
        )}
        <Toggle id="strava">How to get your runs out of Strava</Toggle>
        {guide === "strava" && (
          <ol className="guide-steps">
            <li><b>Everything:</b> on strava.com, go to Settings → My Account → <b>Download or Delete Your Account</b> → Request your archive. Strava emails a link, usually within a few hours. Import the .zip here as it is.</li>
            <li><b>One run:</b> open it on strava.com, tap ⋯ → <b>Export GPX</b>, and import that file. On a phone, switch the browser to the desktop site first: the Strava app can&apos;t export.</li>
          </ol>
        )}
      </div>

      <div className="card section">
        <div className="card-title" style={{ marginBottom: 6 }}>Automatically from your iPhone (paid app)</div>
        <p className="settings-hint">
          Once this is set up, every run you record in Strava shows up here by itself. Strava saves the run to Apple Health,
          and the Health Auto Export app sends it on to AstroFit. That app&apos;s automatic sending is a paid upgrade, and there&apos;s
          no free way to do it: iPhone Shortcuts can&apos;t read workouts. Not paying? Use <b>From a file</b> above.
        </p>

        <div className="setup-step">
          <div className="setup-num">1</div>
          <div>
            <div className="settings-label">Let Strava save runs to Apple Health</div>
            <div className="settings-hint">In the Strava app: <b>You → ⚙ Settings → Applications, Services, and Devices → Health</b>, and turn it on.</div>
          </div>
        </div>

        <div className="setup-step">
          <div className="setup-num">2</div>
          <div style={{ flex: 1, minWidth: 0 }}>
            <div className="settings-label">Make your import key</div>
            <div className="settings-hint">
              This gives you an <b>address</b> (where your phone sends runs) and a <b>key</b> (a password that proves the runs are yours).
              You don&apos;t do anything with them here: you paste both into an app on your iPhone in step 3.
            </div>
            <div className="settings-hint" style={{ marginTop: 4 }}>
              {key?.exists ? `Key made ${new Date(key.createdAt!).toLocaleDateString()}${key.lastUsed ? ` · last run received ${new Date(key.lastUsed).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" })}` : " · nothing received yet"}` : "No key yet."}
            </div>
            <div className="flex gap-2" style={{ marginTop: 8, flexWrap: "wrap" }}>
              <button className={key?.exists ? "btn-secondary btn-sm" : "btn-primary btn-sm"} onClick={makeKey}>{key?.exists ? "Make a new key" : "Make a key"}</button>
              {key?.exists && <button className="btn-ghost btn-sm" onClick={async () => { if (confirm("Turn off automatic import? The key stops working.")) setKey(await api<KeyStatus>("/api/import/key", { method: "DELETE" })); }}>Turn off</button>}
            </div>
            {key?.exists && (
              <div className="form-stack" style={{ marginTop: 10 }}>
                <div className="form-group"><label className="form-label">Address</label>
                  <div className="flex gap-2"><input className="form-input key-input" readOnly value={endpoint} onFocus={e => e.target.select()} /><button className="btn-secondary btn-sm" onClick={() => copy(endpoint)}>Copy</button></div></div>
                {key.key ? (
                  <div className="form-group"><label className="form-label">Key</label>
                    <div className="flex gap-2"><input className="form-input key-input" readOnly value={key.key} onFocus={e => e.target.select()} /><button className="btn-secondary btn-sm" onClick={() => copy(key.key!)}>Copy</button></div>
                    <p className="settings-hint" style={{ margin: "4px 0 0" }}>Copy it now: for safety it&apos;s only shown this once. Lost it? Tap <b>Make a new key</b> and paste the new one in instead.</p></div>
                ) : (
                  <p className="settings-hint" style={{ margin: 0 }}>Key: hidden for safety. If you no longer have it, tap <b>Make a new key</b>.</p>
                )}
              </div>
            )}
          </div>
        </div>

        <div className="setup-step">
          <div className="setup-num">3</div>
          <div style={{ flex: 1, minWidth: 0 }}>
            <div className="settings-label">Paste the address and key into Health Auto Export on your iPhone</div>
            <div className="settings-hint">Tap below for the steps.</div>
            <div className="form-stack" style={{ marginTop: 8 }}>
              <Toggle id="hae">Health Auto Export app (easiest, includes the map)</Toggle>
              {guide === "hae" && (
                <ol className="guide-steps">
                  <li>Install <b>Health Auto Export – JSON+CSV</b> from the App Store. Sending automatically needs its paid upgrade.</li>
                  <li>Open <b>Automations → New → REST API</b>.</li>
                  <li><b>URL:</b> paste the <b>Address</b> from step 2.</li>
                  <li>Under <b>Headers</b>, add one: name <b>Authorization</b>, value <b>Bearer</b>, a space, then paste your <b>Key</b>. For example: <code>Bearer abc123…</code></li>
                  <li>Data type: <b>Workouts</b>. Turn on <b>Include route data</b>. Format: <b>JSON</b>. Period: <b>Since last sync</b>.</li>
                  <li>Turn the automation on, and tap <b>Manual export</b> once to send what&apos;s already there. Come back here: step 2 should say when the last run was received.</li>
                </ol>
              )}
            </div>
          </div>
        </div>
      </div>
      {shot && <ScreenshotImport onClose={() => setShot(false)} onSaved={id => { setShot(false); setSavedId(id); }} />}
    </div>
  );
}
