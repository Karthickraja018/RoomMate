import { cache } from "react";
import { redirect } from "next/navigation";
import { z } from "zod";
import { supabaseConfig } from "@/lib/supabase/config";
import { createClient } from "@/lib/supabase/server";

export const inviteCode = z.string().regex(/^[a-f0-9]{32}$/);
export const displayName = z.string().trim().min(2).max(60);

export const getIdentity = cache(async () => {
  if (!supabaseConfig()) return null;
  const client = await createClient();
  const { data, error } = await client.auth.getClaims();
  if (error || !data?.claims.sub) return null;
  return { client, userId: data.claims.sub, email: data.claims.email };
});

export async function requireIdentity() {
  const identity = await getIdentity();
  if (!identity) redirect("/login");
  return identity;
}

export function afterAuth(code: string | undefined) {
  return code ? `/join?invite=${code}` : "/dashboard";
}

export function loginLink(code: string | undefined) {
  return code ? `/login?invite=${code}` : "/login";
}

export function siteOrigin() {
  if (process.env.NEXT_PUBLIC_SITE_URL) return new URL(process.env.NEXT_PUBLIC_SITE_URL).origin;
  if (process.env.VERCEL_URL) return `https://${process.env.VERCEL_URL}`;
  return "http://127.0.0.1:3000";
}
