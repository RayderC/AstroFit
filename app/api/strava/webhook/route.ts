import { NextRequest, NextResponse } from "next/server";
import { handleWebhookEvent, verifyToken } from "@/lib/strava";

// Strava calls this, not a signed-in browser, so it skips the usual auth wrapper.
// GET: Strava checking the subscription. POST: an activity was created, changed or deleted.

export function GET(req: NextRequest) {
  const q = req.nextUrl.searchParams;
  const want = verifyToken();
  if (q.get("hub.mode") !== "subscribe" || !want || q.get("hub.verify_token") !== want) {
    return NextResponse.json({ message: "Forbidden" }, { status: 403 });
  }
  return NextResponse.json({ "hub.challenge": q.get("hub.challenge") });
}

export async function POST(req: NextRequest) {
  const event = await req.json().catch(() => null);
  // Strava wants an answer within 2 seconds, so do the work after replying.
  if (event && typeof event === "object") {
    void handleWebhookEvent(event).catch(e => console.error("[strava] webhook", (e as Error).message));
  }
  return NextResponse.json({ ok: true });
}
