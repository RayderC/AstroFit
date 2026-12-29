import { NextRequest, NextResponse } from "next/server";
import { answerAccounts, MAX_ACCOUNTS_BODY } from "@/lib/accountsCore";
import { managed } from "@/lib/amethystAccounts";
import { SSO_APP, ssoConfig } from "@/lib/sso";

/** Amethyst managing AstroFit's accounts, signed with the shared secret instead of a login. See lib/accountsCore.ts. */
export async function POST(req: NextRequest) {
  if (Number(req.headers.get("content-length")) > MAX_ACCOUNTS_BODY) return NextResponse.json({ message: "That's too large" }, { status: 413 });
  const raw = await req.text();
  if (raw.length > MAX_ACCOUNTS_BODY) return NextResponse.json({ message: "That's too large" }, { status: 413 });
  const { status, json } = answerAccounts(ssoConfig()?.secret, SSO_APP, req.headers.get("x-amethyst"), raw, managed);
  return NextResponse.json(json, { status, headers: { "Cache-Control": "no-store" } });
}
