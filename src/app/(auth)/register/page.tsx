import Link from "next/link";
import { redirect } from "next/navigation";
import { ActionForm } from "@/components/action-form";
import { afterAuth, getIdentity, inviteCode, loginLink } from "@/lib/auth";
import { register } from "../actions";
import { supabaseConfig } from "@/lib/supabase/config";

export const metadata = { title: "Create an account" };

export default async function Register({ searchParams }: { searchParams: Promise<{ invite?: string }> }) {
  const code = inviteCode.safeParse((await searchParams).invite).data;
  if (await getIdentity()) redirect(afterAuth(code));

  return (
    <>
      <h1 className="page-title mb-5">Create an account</h1>
      {code && <p className="feedback mb-4">Register with the email address that received your invitation. You’ll confirm it, then join your household.</p>}
      {!supabaseConfig() && <p role="status" className="feedback mb-4">The application needs a Supabase connection before you can register.</p>}
      <ActionForm action={register} label="Create account">
        {code && <input type="hidden" name="invite" value={code} />}
        <label className="field">Display name<input name="name" autoComplete="nickname" minLength={2} maxLength={60} required /></label>
        <label className="field">Email<input name="email" type="email" autoComplete="email" required /></label>
        <label className="field">Password<input name="password" type="password" autoComplete="new-password" minLength={8} maxLength={72} required /></label>
      </ActionForm>
      <p className="muted mt-5">Already registered? <Link className="text-link" href={loginLink(code)}>Sign in</Link></p>
    </>
  );
}
