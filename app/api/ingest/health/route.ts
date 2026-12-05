import { NextRequest, NextResponse } from "next/server";
import { ingestHealth, userForKey } from "@/lib/healthImport";
import { checkRateLimit } from "@/lib/rateLimit";
import { clientIp } from "@/lib/api";

// A phone sends workouts here (iPhone Shortcut or Health Auto Export). There's no browser session,
// so it proves who it is with the personal key from Settings: "Authorization: Bearer af_…", or ?key=.
const MAX = 30 * 1024 * 1024;

export async function POST(req: NextRequest) {
  if (!checkRateLimit(`ingest:${clientIp(req)}`, 60, 60_000)) return NextResponse.json({ error: "Too many requests" }, { status: 429 });
  const auth = req.headers.get("authorization")?.replace(/^Bearer\s+/i, "").trim();
  const userId = userForKey(auth || req.nextUrl.searchParams.get("key") || req.headers.get("x-api-key"));
  if (!userId) return NextResponse.json({ error: "That key isn't right. Make a new one in AstroFit → Settings → Import runs." }, { status: 401 });
  if (Number(req.headers.get("content-length")) > MAX) return NextResponse.json({ error: "Too large" }, { status: 413 });
  let body: unknown;
  try { body = JSON.parse(await req.text()); }
  catch { return NextResponse.json({ error: "Send JSON" }, { status: 400 }); }
  try {
    const r = ingestHealth(userId, body);
    return NextResponse.json({ ok: true, ...r, message: r.imported ? `Imported ${r.imported}` : "Nothing new" });
  } catch (e) {
    console.error("[ingest]", e);
    return NextResponse.json({ error: "Server error" }, { status: 500 });
  }
}
