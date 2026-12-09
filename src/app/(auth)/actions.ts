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
  if (error) return { error: "Sign-in failed. Check your email and password and confirm your email if needed." };
  redirect(afterAuth(inviteCode.safeParse(form.get("invite")).data));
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
  return { message: "Check your email for a confirmation link." };
}

export async function signOut() {
  const client = await createClient();
  const { error } = await client.auth.signOut({ scope: "local" });
  if (error) redirect("/dashboard?status=sign-out-failed");
  redirect("/login");
}
