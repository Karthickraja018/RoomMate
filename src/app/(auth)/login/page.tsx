import Link from "next/link";
import { redirect } from "next/navigation";
import { ActionForm } from "@/components/action-form";
import { afterAuth, getIdentity, inviteCode } from "@/lib/auth";
import { signIn } from "../actions";
import { supabaseConfig } from "@/lib/supabase/config";

export const metadata = { title: "Sign in" };

export default async function Login({ searchParams }: {
  searchParams: Promise<{ invite?: string; error?: string }>;
}) {
  const query = await searchParams;
  const code = inviteCode.safeParse(query.invite).data;
  if (await getIdentity()) redirect(afterAuth(code));

  return (
    <>
      <h1 className="page-title mb-5">Sign in</h1>
      {code && <p className="feedback mb-4">Sign in with the email address that received your invitation. No account yet? Create one below.</p>}
      {query.error === "confirmation" && <p role="alert" className="feedback feedback-error mb-4">This confirmation link could not be used. Try signing in or requesting a new link.</p>}
      {!supabaseConfig() && <p role="status" className="feedback mb-4">The application needs a Supabase connection before accounts can sign in.</p>}
      <ActionForm action={signIn} label="Sign in">
        {code && <input type="hidden" name="invite" value={code} />}
        <label className="field">Email<input name="email" type="email" autoComplete="email" required /></label>
        <label className="field">Password<input name="password" type="password" autoComplete="current-password" required /></label>
      </ActionForm>
      <p className="muted mt-5">New to RoomMate? <Link className="text-link" href={code ? `/register?invite=${code}` : "/register"}>Create an account</Link></p>
    </>
  );
}
