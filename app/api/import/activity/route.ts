import { bad, HttpError, route } from "@/lib/api";
import { parseActivityFile, saveIncoming, type Incoming } from "@/lib/cardioImport";
import { rollIfRecent } from "@/lib/repo/pets";
import crypto from "crypto";

const MAX = 50 * 1024 * 1024;

/**
 * One activity from a file or a Strava archive.
 * - The file itself as the body, with ?file=name (and from a Strava archive: &stravaId=&name=&type=).
 * - Or JSON { summary } for an archive entry with no file (a manual entry on Strava).
 * - Or JSON { summary, screenshot: true } for a run read off a screenshot and checked by the user.
 */
export const POST = route(async ({ req, user }) => {
  const q = req.nextUrl.searchParams;
  const stravaId = q.get("stravaId")?.replace(/\D/g, "") || null;
  let a: Incoming;
  let source = stravaId ? "strava" : "file";
  if ((req.headers.get("content-type") ?? "").includes("application/json")) {
    const b = await req.json().catch(() => { throw bad("Invalid JSON"); });
    const s = b?.summary ?? {};
    if (b?.screenshot === true) source = "screenshot";
    a = {
      start: String(s.start ?? ""), elapsedS: Number(s.elapsedS) || 0, movingS: Number(s.movingS) || null,
      distanceM: Number(s.distanceM) || null, elevationM: Number(s.elevationM) || null, avgHr: Number(s.avgHr) || null,
      calories: Number(s.calories) || null, kind: String(s.type ?? "Run"), name: s.name ? String(s.name) : null,
    };
  } else {
    if (Number(req.headers.get("content-length")) > MAX) throw new HttpError(413, "That file is over 50 MB.");
    const buf = Buffer.from(await req.arrayBuffer());
    if (!buf.length) throw bad("The file is empty.");
    if (buf.length > MAX) throw new HttpError(413, "That file is over 50 MB.");
    try { a = await parseActivityFile(q.get("file") ?? "", buf); }
    catch (e) { throw bad((e as Error).message || "Couldn't read that file."); }
    // The archive's list knows the real name and type better than the file does.
    if (q.get("name")) a.name = q.get("name");
    if (q.get("type")) a.kind = q.get("type")!;
  }
  const notes = (q.get("notes") ?? "").slice(0, 2000);
  if (notes) a.notes = notes;
  const key = stravaId ?? `${a.start}|${crypto.createHash("sha1").update(a.kind).digest("hex").slice(0, 8)}`;
  const tz = req.headers.get("x-time-zone");
  const r = saveIncoming(user.id, source, key, a, tz);
  if (r.imported && r.sessionId) rollIfRecent(user, r.sessionId, tz);
  return r;
}, { raw: true });
