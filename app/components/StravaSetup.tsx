"use client";

import KeySetup, { type KeyStatus } from "@/app/components/KeySetup";
import { api, useApi } from "@/lib/client";

const ext = (href: string, label: string) => <a href={href} target="_blank" rel="noopener noreferrer">{label}</a>;

/** Admin page: the Strava API app everyone's link goes through. */
export default function StravaSetup() {
  const { data, reload } = useApi<{ strava: KeyStatus & { webhook: boolean; clientId: string | null } }>("/api/admin/integrations");
  const host = typeof window !== "undefined" ? window.location.host : "your AstroFit address";
  const s = data?.strava;
  return (
    <KeySetup
      title="Strava"
      description={<>Lets each person link their Strava account in Settings. Their runs and rides come in automatically, and they can send a finished workout to Strava with a tap. Free.{s?.configured && <> Instant sync is <b>{s.webhook ? "on" : "off"}</b>{s.webhook ? "" : ". Without it, new activities come in when someone opens Today"}.</>}</>}
      guideTitle="How to set up Strava (about 3 minutes)"
      status={s}
      fields={[
        { id: "clientId", label: "Client ID", placeholder: "A number, like 123456" },
        { id: "clientSecret", label: "Client Secret", placeholder: "40 letters and numbers" },
      ]}
      steps={[
        <>Go to {ext("https://www.strava.com/settings/api", "strava.com/settings/api")} and sign in.</>,
        <>Fill in the form. Name: <b>AstroFit</b>. Category: anything. Website: your AstroFit address. <b>Authorization Callback Domain</b>: <b>{host.replace(/:\d+$/, "")}</b> (just the domain, no https:// and no path). Upload any picture as the icon if it asks.</>,
        <>Copy the <b>Client ID</b>, then tap <b>Show</b> next to Client Secret and copy that too.</>,
        <>Paste both below and tap <b>Save</b>.</>,
        <>Tap <b>Turn on instant sync</b> so new activities show up within a minute. This only works when AstroFit is open to the internet over https (through your Cloudflare tunnel, for example).</>,
        <>Everyone can now go to <b>Settings → Strava</b> and tap <b>Connect with Strava</b>. A new Strava app allows one person until you ask Strava to raise the limit, which is free.</>,
      ]}
      testLabel="Turn on instant sync"
      onSave={async v => {
        await api("/api/admin/integrations", { method: "PUT", body: { strava: v ? { clientId: v.clientId, clientSecret: v.clientSecret } : null } });
        await reload();
      }}
      onTest={async () => { const r = await api<{ message: string }>("/api/admin/strava", { method: "POST" }); await reload(); return r.message; }}
    />
  );
}
