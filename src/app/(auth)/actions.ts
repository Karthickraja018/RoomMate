"use server";

import { redirect } from "next/navigation";
import { z } from "zod";
import type { ActionResult } from "@/lib/action-result";
import { afterAuth, displayName, inviteCode, siteOrigin } from "@/lib/auth";
import { supabaseConfig } from "@/lib/supabase/config";
import { createClient } from "@/lib/supabase/server";

const credentials = z.object({ email: z.email().max(254), password: z.string().min(1).max(128) });
const registration = credentials.extend({ name: displayName, password: z.string().min(8).max(72) });

export async function signIn(_: ActionResult, form: FormData): Promise<ActionResult> {
  if (!supabaseConfig()) return { error: "Set up Supabase to enable sign-in." };
  const input = credentials.safeParse(Object.fromEntries(form));
  if (!input.success) return { error: "Enter a valid email and password." };
  const client = await createClient();
  const { error } = await client.auth.signInWithPassword(input.data);
  const code = inviteCode.safeParse(form.get("invite")).data;
  if (error) {
    if (error.code === "email_not_confirmed") return { error: "Confirm your email first. Open the confirmation link we sent you, then sign in." };
    return { error: code
      ? "Sign-in failed. Check your email and password. If you’re new to RoomMate, create an account with the invited email address."
      : "Sign-in failed. Check your email and password and confirm your email if needed." };
  }
  redirect(afterAuth(code));
}

export async function register(_: ActionResult, form: FormData): Promise<ActionResult> {
  if (!supabaseConfig()) return { error: "Set up Supabase to enable registration." };
  const input = registration.safeParse(Object.fromEntries(form));
  if (!input.success || Buffer.byteLength(input.data.password, "utf8") > 72) {
    return { error: "Enter a valid email, a name between 2 and 60 characters, and a password between 8 and 72 bytes." };
  }
  const code = inviteCode.safeParse(form.get("invite")).data;
  const callback = new URL("/auth/confirm", siteOrigin());
  callback.searchParams.set("invite", code ?? "");
  const client = await createClient();
  const { data, error } = await client.auth.signUp({
    email: input.data.email,
    password: input.data.password,
    options: { data: { display_name: input.data.name }, emailRedirectTo: callback.toString() },
  });
  if (error) return { error: "Registration could not be completed. Check your details and try again." };
  if (data.session) redirect(afterAuth(code));
  // Supabase hides existing accounts by returning a user with no identities and sending no email.
  if (data.user && data.user.identities?.length === 0) {
    return { message: "If this email is new, a confirmation link is on its way. If you already have an account, sign in instead." };
  }
  return { message: "Check your email for a confirmation link, then open it to continue." };
}

export async function signOut() {
  const client = await createClient();
  const { error } = await client.auth.signOut({ scope: "local" });
  if (error) redirect("/dashboard?status=sign-out-failed");
  redirect("/login");
}
