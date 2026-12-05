import { route } from "@/lib/api";
import { originFrom } from "@/lib/ssoCore";
import { subscribeWebhook } from "@/lib/strava";

/** POST: turn on instant sync (a Strava webhook pointed at this server's address). */
export const POST = route(({ req }) => subscribeWebhook(originFrom(n => req.headers.get(n))).then(message => ({ message })), { admin: true });
