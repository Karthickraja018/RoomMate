import { type NextRequest, NextResponse } from "next/server";
import { afterAuth, inviteCode, siteOrigin } from "@/lib/auth";
import { supabaseConfig } from "@/lib/supabase/config";
import { createClient } from "@/lib/supabase/server";

export async function GET(request: NextRequest) {
  const params = request.nextUrl.searchParams;
  const invite = inviteCode.safeParse(params.get("invite")).data;
  const failure = new URL("/login?error=confirmation", siteOrigin());
  if (invite) failure.searchParams.set("invite", invite);
  const token = params.get("token_hash");
  const code = params.get("code");

  if (!supabaseConfig() || (!token && !code)) return NextResponse.redirect(failure);
  const client = await createClient();
  const { error } = token
    ? await client.auth.verifyOtp({ token_hash: token, type: "email" })
    : await client.auth.exchangeCodeForSession(code!);

  return NextResponse.redirect(error ? failure : new URL(afterAuth(invite), siteOrigin()));
}
