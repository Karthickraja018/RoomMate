import { CalendarClock, UsersRound } from "lucide-react";
import { redirect } from "next/navigation";
import { ActionForm } from "@/components/action-form";
import { requireIdentity } from "@/lib/auth";
import { availabilityLabel, type RoommateAvailability } from "@/lib/availability";
import { getMembership } from "@/lib/households";
import { becomeAvailable, cancelAvailability, saveAvailability } from "./actions";

export const metadata = { title: "Availability" };

export default async function AvailabilityPage() {
  const { client, userId } = await requireIdentity();
  const member = await getMembership();
  if (!member) redirect("/dashboard");
  const id = member.household_id;
  const [household, roommates, periods] = await Promise.all([
    client.from("households").select("time_zone").eq("id", id).single(),
    client.rpc("household_availability", { target_household: id }),
    client.from("member_availability")
      .select("id, state, starts_at, ends_at, reason, ended_early_at, cancelled_at")
      .eq("household_id", id).eq("member_id", userId).order("starts_at", { ascending: false }).limit(100),
  ]);
  if (household.error || roommates.error || periods.error) throw new Error("Could not load availability.");

  const roster = roommates.data as RoommateAvailability[];
  const self = roster.find((roommate) => roommate.member_id === userId);
  const zone = household.data.time_zone;
  const format = new Intl.DateTimeFormat("en-IN", { timeZone: zone, dateStyle: "medium", timeStyle: "short" });
  const now = new Date().getTime();

  return (
    <>
      <h1 className="text-4xl font-bold tracking-tight">Availability</h1>
      <p className="muted mt-2 mb-6 text-sm">Set when you can take chores. Times use {zone}.</p>
      <div className="grid items-start gap-4 lg:grid-cols-[1.2fr_1fr]">
        <div className="grid gap-4">
          <section className="panel">
            <CalendarClock className="mb-2 text-[var(--accent)]" size={21} aria-hidden="true" />
            <h2 className="section-title">Your availability</h2>
            <p className="muted mt-1 mb-4 text-sm">Current status: {availabilityLabel(self?.state ?? "available")}</p>
            {self && self.state !== "available" && (
              <div className="mb-5">
                <ActionForm action={becomeAvailable.bind(null, id)} label="Make me available now" secondary>{null}</ActionForm>
              </div>
            )}
            <ActionForm action={saveAvailability.bind(null, id)} label="Save availability">
              <label className="field">Status
                <select name="state">
                  <option value="busy">Busy</option>
                  <option value="out">Going outside</option>
                  <option value="unavailable">Unavailable</option>
                  <option value="leave">On leave</option>
                </select>
              </label>
              <div className="grid gap-3 sm:grid-cols-2">
                <label className="field">Start time<input type="datetime-local" name="starts" /></label>
                <label className="field">End time<input type="datetime-local" name="ends" /></label>
              </div>
              <p className="muted text-sm">Leave the start blank to begin now. Leave the end blank to stay unavailable until you change it.</p>
              <label className="field">Private reason<textarea name="reason" rows={2} maxLength={300} /></label>
            </ActionForm>
          </section>
          <section className="panel">
            <h2 className="section-title mb-3">Your availability history</h2>
            {periods.data.length === 0 && <p className="muted text-sm">Your availability changes will appear here.</p>}
            <ul className="divide-y divide-[var(--line)]">
              {periods.data.map((period) => {
                const upcoming = !period.cancelled_at && Date.parse(period.starts_at) > now;
                const end = period.ended_early_at ?? period.ends_at;
                return (
                  <li key={period.id} className="grid gap-1 py-3">
                    <h3 className="font-semibold">
                      {availabilityLabel(period.state)}
                      {period.cancelled_at ? " · Cancelled" : upcoming ? " · Scheduled" : ""}
                    </h3>
                    <p className="muted text-sm">
                      {format.format(new Date(period.starts_at))} · {end ? format.format(new Date(end)) : "No end time"}
                    </p>
                    {period.reason && <p className="text-sm break-words">{period.reason}</p>}
                    {upcoming && (
                      <ActionForm action={cancelAvailability.bind(null, id, period.id)} label="Cancel scheduled entry" secondary>{null}</ActionForm>
                    )}
                  </li>
                );
              })}
            </ul>
          </section>
        </div>
        <section className="panel">
          <UsersRound className="mb-2 text-[var(--accent)]" size={21} aria-hidden="true" />
          <h2 className="section-title">Roommates now</h2>
          <ul className="mt-2 divide-y divide-[var(--line)]">
            {roster.map((roommate) => (
              <li key={roommate.member_id} className="flex flex-wrap items-center justify-between gap-2 py-3">
                <span className="font-semibold">{roommate.display_name}{roommate.member_id === userId ? " (you)" : ""}</span>
                <span className="rounded-full bg-[var(--soft)] px-3 py-1 text-xs font-semibold text-[var(--accent-dark)]">
                  {availabilityLabel(roommate.state)}
                </span>
              </li>
            ))}
          </ul>
        </section>
      </div>
    </>
  );
}
