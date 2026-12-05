import { bad, route } from "@/lib/api";
import { aiStatus } from "@/lib/coachAi";
import { setSetting } from "@/lib/settings";
import { saveStravaConfig, stravaStatus } from "@/lib/strava";

/** Optional services and whether they're set up. Keys never leave the server, only their last few characters. */
export const GET = route(() => ({ gemini: aiStatus(), strava: stravaStatus() }), { admin: true });

export const PUT = route(({ body }) => {
  const b = body ?? {};
  if (b.gemini !== undefined) {
    if (b.gemini === null) setSetting("gemini_api_key", null);
    else {
      const key = typeof b.gemini?.apiKey === "string" ? b.gemini.apiKey.trim() : "";
      // Older keys look like "AIza…"; newer ones like "AQ.Ab8…", with a dot. Spaces mean something else got pasted.
      if (!/^[\w.\-]{20,300}$/.test(key)) throw bad("That doesn't look like a Gemini API key. Copy the whole key from AI Studio, with no spaces.");
      setSetting("gemini_api_key", key);
    }
  }
  if (b.strava !== undefined) {
    if (b.strava === null) saveStravaConfig(null);
    else saveStravaConfig({ clientId: String(b.strava?.clientId ?? "").trim(), clientSecret: String(b.strava?.clientSecret ?? "").trim() });
  }
  return { gemini: aiStatus(), strava: stravaStatus() };
}, { admin: true });
