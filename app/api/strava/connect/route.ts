import crypto from "crypto";
import { NextResponse } from "next/server";
import { route } from "@/lib/api";
import { originFrom } from "@/lib/ssoCore";
import { authUrl } from "@/lib/strava";

const STATE_COOKIE = "astrofit_strava_state";

/** GET /api/strava/connect: off to Strava to approve the link. */
export const GET = route(({ req }) => {
  const origin = originFrom(n => req.headers.get(n));
  const state = crypto.randomBytes(24).toString("base64url");
  const res = NextResponse.redirect(authUrl(origin, state));
  res.cookies.set(STATE_COOKIE, state, { httpOnly: true, sameSite: "lax", path: "/api/strava", maxAge: 600, secure: origin.startsWith("https:") });
  return res;
});
