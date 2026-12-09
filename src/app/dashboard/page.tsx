import { House, Settings, UserRound, UsersRound } from "lucide-react";
import Link from "next/link";
import { ActionForm } from "@/components/action-form";
import { requireIdentity } from "@/lib/auth";
import { getMembership, starterZones } from "@/lib/households";
import { createHousehold, createInvitation, manageMember, saveSettings, updateName } from "./actions";

function TimeZone({ value = "Asia/Kolkata", id }: { value?: string; id: string }) {
  return (
    <label className="field">
      Time zone
      <input name="timezone" list={id} defaultValue={value} maxLength={80} required />
      <datalist id={id}>{starterZones.map((zone) => <option key={zone} value={zone} />)}</datalist>
    </label>
  );
}

export default async function Dashboard({ searchParams }: { searchParams: Promise<{ status?: string }> }) {
  const { client, userId } = await requireIdentity();
  const [membership, profile, query] = await Promise.all([
    getMembership(),
    client.from("profiles").select("display_name").eq("id", userId).single(),
    searchParams,
  ]);
  if (profile.error) throw new Error("Could not load profile.");

  const profilePanel = (
    <section className="panel">
      <UserRound className="mb-2 text-[var(--accent)]" size={21} aria-hidden="true" />
      <h2 className="section-title mb-4">Your profile</h2>
      <ActionForm action={updateName} label="Save display name" secondary>
        <label className="field">Display name<input name="name" defaultValue={profile.data.display_name} required minLength={2} maxLength={60} /></label>
      </ActionForm>
    </section>
  );
  const signOutError = query.status === "sign-out-failed"
    ? <p role="alert" className="feedback feedback-error mb-4">Sign-out failed. Try again.</p>
    : null;

  if (!membership) {
    return (
      <>
        {signOutError}
        <h1 className="mb-2 text-4xl font-bold tracking-tight">Welcome, {profile.data.display_name}</h1>
        <p className="muted mb-6">Create a household or join one with an invitation from a roommate.</p>
        <div className="grid gap-4 md:grid-cols-2">
          <section className="panel">
            <House className="mb-2 text-[var(--accent)]" size={21} aria-hidden="true" />
            <h2 className="section-title mb-4">Create a household</h2>
            <ActionForm action={createHousehold} label="Create household">
              <label className="field">Household name<input name="name" required minLength={2} maxLength={80} /></label>
              <TimeZone id="onboarding-timezones" />
            </ActionForm>
            <Link className="text-link mt-5 inline-block text-sm" href="/join">Enter an invitation code</Link>
          </section>
          {profilePanel}
        </div>
      </>
    );
  }

  const isAdmin = membership.role === "admin";
  const householdId = membership.household_id;
  const [household, roster] = await Promise.all([
    client.from("households").select("name, time_zone, verification_mode, replacement_minutes").eq("id", householdId).single(),
    client.from("household_members").select("user_id, role, active, profiles(display_name)").eq("household_id", householdId).order("joined_at"),
  ]);
  if (household.error || roster.error) throw new Error("Could not load household.");
  const activeCount = roster.data.filter((member) => member.active).length;

  return (
    <>
      {signOutError}
      <div className="mb-6 flex flex-wrap items-end justify-between gap-3">
        <div>
          <p className="muted text-sm">Household</p>
          <h1 className="text-4xl font-bold tracking-tight">{household.data.name}</h1>
        </div>
        <span className="rounded-full bg-[var(--soft)] px-3 py-1 text-sm font-semibold text-[var(--accent-dark)]">{activeCount} of 6 active members</span>
      </div>
      <div className="grid items-start gap-4 md:grid-cols-[1.35fr_1fr]">
        <section className="panel md:row-span-2">
          <UsersRound className="mb-2 text-[var(--accent)]" size={21} aria-hidden="true" />
          <h2 className="section-title">Roommates</h2>
          <ul className="my-3 divide-y divide-[var(--line)]">
            {roster.data.map((member) => {
              const profile = Array.isArray(member.profiles) ? member.profiles[0] : member.profiles;
              return (
                <li key={member.user_id} className="grid gap-2 py-3">
                  <div>
                    <p className="font-semibold">{profile?.display_name ?? "Roommate"}{member.user_id === userId ? " (you)" : ""}</p>
                    <p className="muted text-sm">{member.role === "admin" ? "Administrator" : "Member"}{!member.active ? " · Inactive" : ""}</p>
                  </div>
                  {isAdmin && member.active && (
                    <ActionForm action={manageMember.bind(null, householdId, member.user_id)} label="Apply member change" secondary>
                      <label className="field max-w-64">
                        Change membership
                        <select name="operation" defaultValue="" required>
                          <option value="" disabled>Choose an action</option>
                          {member.role === "member" ? <option value="promote">Make administrator</option> : <option value="demote">Make member</option>}
                          <option value="deactivate">Deactivate member</option>
                        </select>
                      </label>
                    </ActionForm>
                  )}
                </li>
              );
            })}
          </ul>
          {isAdmin && activeCount < 6 && (
            <ActionForm action={createInvitation.bind(null, householdId)} label="Generate invite link">
              <p className="muted text-sm">Share a single-use invitation link. It expires in seven days.</p>
            </ActionForm>
          )}
        </section>
        {profilePanel}
        {isAdmin && (
          <section className="panel">
            <Settings className="mb-2 text-[var(--accent)]" size={21} aria-hidden="true" />
            <h2 className="section-title mb-4">Household settings</h2>
            <ActionForm action={saveSettings.bind(null, householdId)} label="Save settings" secondary>
              <label className="field">Household name<input name="name" defaultValue={household.data.name} required minLength={2} maxLength={80} /></label>
              <TimeZone value={household.data.time_zone} id="settings-timezones" />
              <label className="field">Task verification
                <select name="verification" defaultValue={household.data.verification_mode}>
                  <option value="majority">Majority approval</option>
                  <option value="single">One reviewer</option>
                </select>
              </label>
              <label className="field">Replacement response window (minutes)
                <input name="replacement" type="number" min={5} max={1440} defaultValue={household.data.replacement_minutes} required />
              </label>
            </ActionForm>
          </section>
        )}
      </div>
    </>
  );
}
