"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import Icon from "@/app/components/Icon";
import { MeContext, type Me } from "@/app/components/MeContext";
import { api, useApi } from "@/lib/client";
import OfflineBar from "@/app/components/OfflineBar";
import { clearPhone, flushAll, localActive, pendingCount, prune, savedMe, saveMe, setUser, usePending, useSyncLoop } from "@/lib/offline";
import { useReachable } from "@/lib/net";

const NAV = [
  { href: "/", label: "Today", icon: "today" },
  { href: "/history", label: "History", icon: "history" },
  { href: "/food", label: "Food", icon: "food" },
  { href: "/progress", label: "Progress", icon: "progress" },
  { href: "/routines", label: "Routines", icon: "routines" },
  { href: "/builder", label: "Builder", icon: "builder" },
  { href: "/exercises", label: "Exercises", icon: "exercises" },
  { href: "/body", label: "Body", icon: "body" },
  { href: "/pets", label: "Pets", icon: "pet" },
  { href: "/settings", label: "Settings", icon: "settings" },
];

const TABS = [
  { href: "/", label: "Today", icon: "today" },
  { href: "/history", label: "History", icon: "history" },
  { href: "__workout", label: "Workout", icon: "dumbbell" },
  { href: "/food", label: "Food", icon: "food" },
  { href: "/progress", label: "Progress", icon: "progress" },
];

function isActive(path: string, href: string) {
  return href === "/" ? path === "/" : path === href || path.startsWith(href + "/");
}

export default function AppLayout({ children }: { children: React.ReactNode }) {
  const path = usePathname();
  const router = useRouter();
  const inSession = path.startsWith("/session/");
  const [open, setOpen] = useState(false);
  const { data: me, error, reload } = useApi<Me>("/api/me", () => savedMe<Me>());
  const { data: serverActive, reload: reloadActive } = useApi<{ session: { id: number; name: string } | null }>("/api/sessions/active");
  const online = useReachable();
  const pending = usePending();
  useSyncLoop();
  if (me) setUser(me.id);
  // With no connection, the server's last answer and the phone's own copy say what's in progress.
  const session = localActive(online ? serverActive?.session : serverActive?.session ?? undefined) ?? null;

  useEffect(() => { if (me) saveMe(me); }, [me]);
  useEffect(() => { if (me && online && serverActive) prune(serverActive.session?.id ?? null); }, [me, online, serverActive]);
  const hadUnsent = useRef(false);
  useEffect(() => {
    if (pending.count) { hadUnsent.current = true; return; }
    if (!online || !hadUnsent.current) return;
    // Something just got through: a workout may have ended, and may have left an egg.
    hadUnsent.current = false;
    reloadActive();
    if (!inSession) reload();
  }, [online, pending.count, inSession, reloadActive, reload]);

  useEffect(() => { setOpen(false); reloadActive(); }, [path, reloadActive]);

  async function logout() {
    await flushAll();
    const n = pendingCount();
    if (n && !confirm(`${n} workout ${n === 1 ? "change is" : "changes are"} only on this phone and will be lost if you sign out now. Sign out anyway?`)) return;
    // Stop this device getting rest notifications after signing out.
    try {
      const sub = await (await navigator.serviceWorker?.getRegistration())?.pushManager?.getSubscription();
      if (sub) {
        await api("/api/push/unsubscribe", { body: { endpoint: sub.endpoint } });
        await sub.unsubscribe();
      }
    } catch { /* Signing out matters more than this cleanup. */ }
    await api("/api/logout", { method: "POST" });
    clearPhone();
    // Full navigation so the router drops its cached signed-in pages.
    window.location.replace("/login");
  }

  async function goWorkout() {
    if (session) return router.push(`/session/${session.id}`);
    try {
      await flushAll(); // a workout finished offline has to end before the next one can start
      const s = await api<{ id: number }>("/api/sessions", { body: {} });
      router.push(`/session/${s.id}`);
    } catch (e) { alert(online ? (e as Error).message : "Starting a new workout needs a connection."); }
  }

  if (!me) return <div className="loading" style={{ minHeight: "100vh" }}>{error ?? "Loading…"}</div>;

  const nav = NAV.filter(n => n.href !== "/pets" || me.pet);
  if (me.isAdmin) nav.push({ href: "/admin", label: "Admin", icon: "admin" });

  return (
    <MeContext.Provider value={{ me, reloadMe: reload }}>
      <div className={`dashboard-root ${!online || pending.slow ? "has-offbar" : ""}`}>
        <OfflineBar count={pending.count} slow={pending.slow} storageFull={pending.storageFull} />

        {open && <div className="dash-backdrop" onClick={() => setOpen(false)} />}

        <aside className={`sidebar ${open ? "sidebar-open" : ""}`}>
          <div className="sidebar-logo-wrap">
            <span className="sidebar-logo">AstroFit</span>
            <button className="sidebar-close" onClick={() => setOpen(false)} aria-label="Close">✕</button>
          </div>
          <nav className="sidebar-nav">
            <button className="sidebar-start" onClick={goWorkout}>
              <Icon name={session ? "play" : "plus"} />
              {session ? "Resume workout" : "Start workout"}
            </button>
            {nav.map(n => (
              <Link key={n.href} href={n.href} className={`sidebar-item ${isActive(path, n.href) ? "active" : ""}`}>
                <Icon name={n.icon} />
                {n.label}{n.href === "/pets" && !!me.pet?.eggs && <span className="nav-dot" title="An egg is waiting" />}
              </Link>
            ))}
          </nav>
          <div className="sidebar-footer">
            <div className="sidebar-user">{me.username}</div>
            <button className="sidebar-item" onClick={logout}><Icon name="logout" />Sign out</button>
          </div>
        </aside>

        <main className={`dashboard-main ${inSession ? "in-session" : "has-tabbar"}`}>
          {session && !inSession && (
            <Link href={`/session/${session.id}`} className="active-banner">
              <span className="active-dot" />
              <span>Workout in progress — <b>{session.name}</b></span>
              <Icon name="chevron" />
            </Link>
          )}
          {children}
        </main>

        {!inSession && (
          <nav className="tabbar">
            {TABS.map(t => t.href === "__workout" ? (
              <button key={t.href} className="tabbar-item tabbar-main" onClick={goWorkout}>
                <Icon name={session ? "play" : t.icon} size={22} />
                <span>{session ? "Resume" : "Workout"}</span>
              </button>
            ) : (
              <Link key={t.href} href={t.href} className={`tabbar-item ${isActive(path, t.href) ? "active" : ""}`}>
                <Icon name={t.icon} size={20} />
                <span>{t.label}</span>
              </Link>
            ))}
            <button className="tabbar-item" onClick={() => setOpen(true)}>
              <Icon name="menu" size={20} />
              <span>More</span>
            </button>
          </nav>
        )}
      </div>
    </MeContext.Provider>
  );
}
