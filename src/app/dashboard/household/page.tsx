import { CalendarClock, ChevronRight, UserPlus } from "lucide-react";
import Link from "next/link";
import { redirect } from "next/navigation";
import { ActionForm } from "@/components/action-form";
import { Modal } from "@/components/modal";
import { Avatar } from "@/components/avatar";
import { PageHead } from "@/components/page-head";
import { requireIdentity } from "@/lib/auth";
import { getMembership } from "@/lib/households";
import { featureKeys, householdFeatures } from "@/lib/household-features";
import { createInvitation, createShareLink, manageMember, saveHouseholdFeatures, saveSettings, updateName } from "../actions";
import { TimeZone } from "../time-zone-field";

export const metadata = { title: "Household" };

export default async function HouseholdPage() {
  const { client, userId } = await requireIdentity();
  const membership = await getMembership();
  if (!membership) redirect("/dashboard");
  const householdId = membership.household_id;
  const isAdmin = membership.adminView;
  const [profile, household, roster] = await Promise.all([
    client.from("profiles").select("display_name").eq("id", userId).single(),
    client.from("households").select("name, time_zone, verification_mode, replacement_minutes").eq("id", householdId).single(),
    client.from("household_members").select("user_id, role, active, profiles(display_name)").eq("household_id", householdId).order("joined_at"),
  ]);
  if (profile.error || household.error || roster.error) throw new Error("Could not load household.");
  const activeCount = roster.data.filter((member) => member.active).length;

  return (
    <>
      <PageHead title={household.data.name} sub={`${activeCount} of 6 roommates · ${household.data.time_zone}`}>
        {isAdmin && <a className="button button-secondary button-small" href="#features">Manage features</a>}
      </PageHead>
      <div className="split">
        <div className="stack">
          <section>
            <div className="section-head">
              <h2 className="section-title">Roommates</h2>
              {isAdmin && activeCount < 6 && (
                <Modal label="Invite" title="Invite a roommate" small icon={<UserPlus size={16} aria-hidden="true" />}>
                  <ActionForm action={createShareLink.bind(null, householdId)} label="Get an invitation link">
                    <p className="hint">Make a link and send it on WhatsApp or any chat app. No email needed.</p>
                  </ActionForm>
                  <details className="disclosure disclosure-quiet mt-3">
                    <summary>Or send it by email</summary>
                    <div className="disclosure-body">
                      <ActionForm action={createInvitation.bind(null, householdId)} label="Send invitation" secondary>
                        <label className="field">
                          Roommate’s email address
                          <input type="email" name="email" autoComplete="off" maxLength={254} required placeholder="name@example.com" />
                        </label>
                        <p className="hint">They get a link that works once and expires in seven days.</p>
                      </ActionForm>
                    </div>
                  </details>
                </Modal>
              )}
            </div>
            <ul className="panel panel-flush rows">
              {roster.data.map((member) => {
                const person = Array.isArray(member.profiles) ? member.profiles[0] : member.profiles;
                const display = person?.display_name ?? "Roommate";
                return (
                  <li key={member.user_id}>
                    <div className="row-main">
                      <Avatar name={display} id={member.user_id} size={40} />
                      <div className="grow">
                        <p className="row-title">{display}{member.user_id === userId ? " (you)" : ""}</p>
                        <p className="row-meta">{member.role === "admin" ? "Administrator" : "Member"}{!member.active ? " · Inactive" : ""}</p>
                      </div>
                    </div>
                    {isAdmin && member.active && (
                      <details className="disclosure disclosure-quiet mt-1 ml-[3.25rem]">
                        <summary>Change role or access</summary>
                        <div className="disclosure-body">
                          <ActionForm action={manageMember.bind(null, householdId, member.user_id)} label="Apply change" secondary small>
                            <label className="field max-w-72">
                              Action
                              <select name="operation" defaultValue="" required>
                                <option value="" disabled>Choose an action</option>
                                {member.role === "member" ? <option value="promote">Make administrator</option> : <option value="demote">Make member</option>}
                                <option value="deactivate">Deactivate member</option>
                              </select>
                            </label>
                          </ActionForm>
                        </div>
                      </details>
                    )}
                  </li>
                );
              })}
            </ul>
          </section>
          {!membership.disabledFeatures.includes("availability") && <Link href="/dashboard/availability" className="panel row-main">
            <CalendarClock size={22} aria-hidden="true" />
            <span className="grow"><span className="row-title block">Your availability</span><span className="row-meta block">Mark yourself busy, out, or on leave</span></span>
            <ChevronRight size={20} className="muted" aria-hidden="true" />
          </Link>}
        </div>
        <div className="stack">
          <section className="panel">
            <h2 className="section-title mb-3">Your profile</h2>
            <ActionForm action={updateName} label="Save name" secondary>
              <label className="field">Display name<input name="name" defaultValue={profile.data.display_name} required minLength={2} maxLength={60} /></label>
            </ActionForm>
          </section>
          {isAdmin && (
            <section id="features" className="panel scroll-mt-24">
              <h2 className="section-title">Household features</h2>
              <p className="hint mt-1 mb-4">Choose what your flat uses. Turning a feature off hides its records until you turn it back on.</p>
              <ActionForm action={saveHouseholdFeatures} label="Save features" toast>
                <fieldset className="feature-options">
                  <legend className="sr-only">Available features</legend>
                  {featureKeys.map((feature) => (
                    <label className="check feature-option" key={feature}>
                      <input type="checkbox" name="features" value={feature} defaultChecked={!membership.disabledFeatures.includes(feature)} />
                      <span><span className="row-title block">{householdFeatures[feature].label}</span>
                        <span className="row-meta block">{householdFeatures[feature].description}</span></span>
                    </label>
                  ))}
                </fieldset>
              </ActionForm>
            </section>
          )}
          {isAdmin && (
            <section className="panel">
              <h2 className="section-title mb-3">Household settings</h2>
              <ActionForm action={saveSettings.bind(null, householdId)} label="Save settings">
                <label className="field">Household name<input name="name" defaultValue={household.data.name} required minLength={2} maxLength={80} /></label>
                <TimeZone value={household.data.time_zone} id="settings-timezones" />
                <label className="field">Chore verification
                  <select name="verification" defaultValue={household.data.verification_mode}>
                    <option value="majority">Majority approval</option>
                    <option value="single">One reviewer</option>
                  </select>
                </label>
                <label className="field">Minutes to answer a replacement request
                  <input name="replacement" type="number" min={5} max={1440} defaultValue={household.data.replacement_minutes} required inputMode="numeric" />
                </label>
              </ActionForm>
            </section>
          )}
        </div>
      </div>
    </>
  );
}
