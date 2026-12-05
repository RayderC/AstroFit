import { int, route } from "@/lib/api";
import { checkRateLimit } from "@/lib/rateLimit";
import { HttpError } from "@/lib/api";
import { getLink, pushSession, uploadStatus } from "@/lib/strava";

// GET ?sessionId=: whether this workout has been sent, and whether it can be.
export const GET = route(({ req, user }) => {
  const id = int(req.nextUrl.searchParams.get("sessionId"));
  const l = getLink(user.id);
  return { linked: !!l, canPush: !!l?.scope?.includes("activity:write"), upload: uploadStatus(user.id, id) };
});

// POST { sessionId, startLocal }: send it. Only ever called from a button the person taps.
export const POST = route(async ({ user, body }) => {
  if (!checkRateLimit(`strava-push:${user.id}`, 20, 60_000)) throw new HttpError(429, "Wait a minute and try again.");
  return { upload: await pushSession(user, int(body?.sessionId), String(body?.startLocal ?? "")) };
});
