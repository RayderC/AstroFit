import { bad, HttpError, route } from "@/lib/api";
import { aiEnabled } from "@/lib/coachAi";
import { checkRateLimit } from "@/lib/rateLimit";
import { readScreenshot } from "@/lib/screenshotImport";

const MAX = 8 * 1024 * 1024;
const TYPES = ["image/jpeg", "image/png", "image/webp"];

export const GET = route(() => ({ enabled: aiEnabled() }));

/** The picture as the body, with ?today=YYYY-MM-DD in the user's zone. Answers with what it read; saves nothing. */
export const POST = route(async ({ req, user }) => {
  const type = (req.headers.get("content-type") ?? "").split(";")[0].trim();
  if (!TYPES.includes(type)) throw bad("That isn't a picture AstroFit can read.");
  if (Number(req.headers.get("content-length")) > MAX) throw new HttpError(413, "That picture is too large.");
  // Everyone shares one free daily allowance.
  if (!checkRateLimit(`screenshot:${user.id}`, 30, 60 * 60 * 1000)) throw new HttpError(429, "That's a lot of screenshots for one hour. Try again later.");
  const buf = Buffer.from(await req.arrayBuffer());
  if (!buf.length) throw bad("The picture is empty.");
  if (buf.length > MAX) throw new HttpError(413, "That picture is too large.");
  const q = req.nextUrl.searchParams.get("today") ?? "";
  const today = /^\d{4}-\d{2}-\d{2}$/.test(q) ? q : new Date().toISOString().slice(0, 10);
  return readScreenshot(type, buf, today);
}, { raw: true });
