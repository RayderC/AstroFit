import { NextResponse } from "next/server";
import { route } from "@/lib/api";
import { originFrom } from "@/lib/ssoCore";
import { linkAccount, syncRecent } from "@/lib/strava";

const STATE_COOKIE = "astrofit_strava_state";

/** GET /api/strava/callback: Strava sends the person back here with a code to swap for tokens. */
export const GET = route(async ({ req, user }) => {
  const origin = originFrom(n => req.headers.get(n));
  const q = req.nextUrl.searchParams;
  const done = (params: string) => {
    const r = NextResponse.redirect(new URL(`/settings?${params}`, origin));
    r.cookies.delete({ name: STATE_COOKIE, path: "/api/strava" });
    return r;
  };
  if (q.get("error")) return done("strava_error=" + encodeURIComponent("You didn't approve the link on Strava."));
  const cookie = req.cookies.get(STATE_COOKIE)?.value;
  if (!cookie || cookie !== q.get("state")) return done("strava_error=" + encodeURIComponent("That link didn't start here. Try Connect again."));
  try {
    await linkAccount(user.id, q.get("code") ?? "", q.get("scope") ?? "");
  } catch (e) {
    return done("strava_error=" + encodeURIComponent((e as Error).message));
  }
  void syncRecent(user.id).catch(e => console.error("[strava] first sync", (e as Error).message));
  return done("strava=connected");
});
