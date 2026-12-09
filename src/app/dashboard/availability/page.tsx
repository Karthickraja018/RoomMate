import { redirect } from "next/navigation";
import { ActionForm } from "@/components/action-form";
import { Modal } from "@/components/modal";
import { Avatar } from "@/components/avatar";
import { PageHead } from "@/components/page-head";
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

  const states: Record<string, string> = { available: "chip-ok", busy: "chip-warn", out: "chip-info", unavailable: "chip-bad", leave: "chip-bad" };
  return (
    <>
      <PageHead title="Availability" sub={`Tell roommates when you can’t take chores. Times use ${zone}.`} />
      <div className="split">
        <div className="stack">
          <section className="panel">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="section-title">You are</h2>
              <span className={`chip ${states[self?.state ?? "available"]}`}>{availabilityLabel(self?.state ?? "available")}</span>
            </div>
            {self && self.state !== "available" && (
              <div className="mt-3"><ActionForm action={becomeAvailable.bind(null, id)} label="I’m available now">{null}</ActionForm></div>
            )}
            <div className="mt-3">
              <Modal label="Set a busy period" title="Set a busy period" kind="primary">
                <ActionForm action={saveAvailability.bind(null, id)} label="Save">
                  <label className="field">Status
                    <select name="state">
                      <option value="busy">Busy</option>
                      <option value="out">Going outside</option>
                      <option value="unavailable">Unavailable</option>
                      <option value="leave">On leave</option>
                    </select>
                  </label>
                  <label className="field">Until<input type="datetime-local" name="ends" /></label>
                  <p className="hint">Leave “Until” blank to stay unavailable until you mark yourself available.</p>
                  <details className="more disclosure">
                    <summary>More options</summary>
                    <div className="more-body">
                      <label className="field">From<input type="datetime-local" name="starts" /></label>
                      <p className="hint">Leave blank to start now.</p>
                      <label className="field">Reason (only you can see it)<textarea name="reason" rows={2} maxLength={300} /></label>
                    </div>
                  </details>
                </ActionForm>
              </Modal>
            </div>
          </section>
          <section>
            <div className="section-head"><h2 className="section-title">Your history</h2></div>
            <ul className="panel panel-flush rows">
              {periods.data.length === 0 && <li className="empty">Your availability changes will appear here.</li>}
              {periods.data.map((period) => {
                const upcoming = !period.cancelled_at && Date.parse(period.starts_at) > now;
                const end = period.ended_early_at ?? period.ends_at;
                return (
                  <li key={period.id}>
                    <div className="flex items-center justify-between gap-2">
                      <h3 className="font-semibold">{availabilityLabel(period.state)}</h3>
                      {(period.cancelled_at || upcoming) && <span className={`chip ${period.cancelled_at ? "" : "chip-info"}`}>{period.cancelled_at ? "Cancelled" : "Scheduled"}</span>}
                    </div>
                    <p className="row-meta">{format.format(new Date(period.starts_at))} to {end ? format.format(new Date(end)) : "no end time"}</p>
                    {period.reason && <p className="mt-1 text-sm break-words">{period.reason}</p>}
                    {upcoming && (
                      <div className="mt-2"><ActionForm action={cancelAvailability.bind(null, id, period.id)} label="Cancel this entry" danger small>{null}</ActionForm></div>
                    )}
                  </li>
                );
              })}
            </ul>
          </section>
        </div>
        <section>
          <div className="section-head"><h2 className="section-title">Roommates now</h2></div>
          <ul className="panel panel-flush rows">
            {roster.map((roommate) => (
              <li key={roommate.member_id} className="row-main">
                <Avatar name={roommate.display_name} id={roommate.member_id} size={34} />
                <span className="grow row-title">{roommate.display_name}{roommate.member_id === userId ? " (you)" : ""}</span>
                <span className={`chip ${states[roommate.state]}`}>{availabilityLabel(roommate.state)}</span>
              </li>
            ))}
          </ul>
        </section>
      </div>
    </>
  );
}
