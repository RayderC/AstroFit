import { bad, route } from "@/lib/api";
import { db } from "@/lib/db";
import { getLink, stravaConfig, syncRecent, unlink } from "@/lib/strava";

/** This person's Strava link. */
function status(userId: number) {
  const l = getLink(userId);
  return {
    available: !!stravaConfig(),
    linked: !!l,
    athlete: l?.athlete_name ?? null,
    pull: !!l?.pull,
    canPush: !!l?.scope?.includes("activity:write"),
    lastSync: l?.last_sync ?? null,
  };
}

export const GET = route(({ user }) => status(user.id));

// PATCH { pull: boolean }
export const PATCH = route(({ user, body }) => {
  if (typeof body?.pull !== "boolean") throw bad("pull required");
  db.prepare("UPDATE strava_links SET pull = ? WHERE user_id = ?").run(body.pull ? 1 : 0, user.id);
  return status(user.id);
});

// POST { action: "sync" }
export const POST = route(async ({ user, body }) => {
  if (body?.action !== "sync") throw bad("Unknown action");
  if (!getLink(user.id)) throw bad("Strava isn't connected.");
  db.prepare("UPDATE strava_links SET pull = 1 WHERE user_id = ?").run(user.id);
  const r = await syncRecent(user.id);
  return { ...status(user.id), imported: r.imported };
});

export const DELETE = route(async ({ user }) => {
  await unlink(user.id);
  return status(user.id);
});
