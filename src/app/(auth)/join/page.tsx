import { redirect } from "next/navigation";
import Link from "next/link";
import { ActionForm } from "@/components/action-form";
import { getIdentity, inviteCode, loginLink } from "@/lib/auth";
import { joinHousehold } from "@/app/dashboard/actions";

export const metadata = { title: "Join a household", referrer: "no-referrer" as const };

export default async function Join({ searchParams }: { searchParams: Promise<{ invite?: string }> }) {
  const query = await searchParams;
  const code = inviteCode.safeParse(query.invite).data;
  if (query.invite && !code) {
    return <><h1 className="section-title">Invalid invitation</h1><p className="muted mt-2">Ask your household administrator for a new invite.</p></>;
  }
  if (!(await getIdentity())) {
    if (!code) redirect(loginLink(code));
    return (
      <>
        <h1 className="page-title mb-2">You’re invited to join a household</h1>
        <p className="muted mb-5">Use the email address that received this invitation. New to RoomMate? Create an account first. You’ll confirm your email, then return here to join.</p>
        <div className="form-actions">
          <Link className="button" href={`/register?invite=${code}`}>Create an account</Link>
          <Link className="button button-secondary" href={loginLink(code)}>I already have an account</Link>
        </div>
      </>
    );
  }

  return (
    <>
      <h1 className="page-title mb-4">Join a household</h1>
      <ActionForm action={joinHousehold} label="Join household">
        {code
          ? <><input name="invite" type="hidden" value={code} /><p className="muted">Accept this invitation to join your roommates.</p></>
          : <label className="field">Invitation code<input name="invite" required maxLength={32} /></label>}
      </ActionForm>
      <Link href="/dashboard" className="text-link mt-5 inline-block">Back to RoomMate</Link>
    </>
  );
}
