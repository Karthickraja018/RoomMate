import { notFound, redirect } from "next/navigation";
import Link from "next/link";
import { z } from "zod";
import { ActionForm } from "@/components/action-form";
import { Avatar } from "@/components/avatar";
import { PageHead } from "@/components/page-head";
import { StatusChip } from "@/components/status-chip";
import { Tally } from "@/components/tally";
import { requireIdentity } from "@/lib/auth";
import type { RoommateAvailability } from "@/lib/availability";
import { zoneFormats } from "@/lib/format";
import { getMembership } from "@/lib/households";
import { requestChoreGroceries } from "@/app/dashboard/groceries/actions";
import { CookGroceryFields } from "./cook-groceries";
import { advanceChore, requestSwap, resolveSwap, submitChore, vote } from "./actions";

export const metadata = { title: "Chore details" };
const inWork = ["assigned", "accepted", "in_progress", "reassigned", "overdue", "rejected"];

export default async function ChoreDetails({ params }: { params: Promise<{ id: string }> }) {
  const parsed = z.uuid().safeParse((await params).id);
  if (!parsed.success) notFound();
  const taskId = parsed.data;
  const { client, userId } = await requireIdentity();
  const membership = await getMembership();
  if (!membership) redirect("/dashboard");
  const id = membership.household_id;
  const groceriesEnabled = !membership.disabledFeatures.includes("groceries");
  const contributionsEnabled = !membership.disabledFeatures.includes("contributions");
  const [taskResult, rosterResult, swaps, reviews, trip, requested, buyer] = await Promise.all([
    client.from("tasks").select("id,name,description,category,status,assigned_to,evidence_required,effort_points,scheduled_on,due_at")
      .eq("household_id", id).eq("id", taskId).maybeSingle(),
    client.rpc("household_availability", { target_household: id }),
    client.from("chore_swaps").select("id,requested_by,requested_from,status")
      .eq("household_id", id).eq("task_id", taskId).order("created_at", { ascending: false }).limit(30),
    client.from("chore_submissions").select("id,round,submitted_by,notes,evidence_path,verification_mode,state,chore_votes(reviewer_id,decision,reason)")
      .eq("household_id", id).eq("task_id", taskId).order("round", { ascending: false }).limit(30),
    groceriesEnabled ? client.from("shopping_trips").select("id").eq("household_id", id).eq("task_id", taskId).maybeSingle() : null,
    groceriesEnabled ? client.from("grocery_items").select("id,name,quantity,unit,state,picked_at").eq("household_id", id).eq("requested_for_task", taskId)
      .neq("state", "removed").order("created_at").limit(60) : null,
    groceriesEnabled ? client.rpc("current_grocery_work", { home: id }).maybeSingle() : null,
  ]);
  if (taskResult.error || rosterResult.error || swaps.error || reviews.error || trip?.error || requested?.error || buyer?.error) throw new Error("Could not load the chore.");
  const task = taskResult.data;
  if (!task) notFound();
  const roster = rosterResult.data as RoommateAvailability[];
  const names = new Map(roster.map((member) => [member.member_id, member.display_name]));
  const name = (member: string) => names.get(member) ?? "Former roommate";
  const paths = reviews.data.flatMap(({ evidence_path }) => evidence_path ? [evidence_path] : []);
  const photos = paths.length ? await client.storage.from("chore-evidence").createSignedUrls(paths, 300, { download: true }) : null;
  const photoLinks = new Map(photos?.data?.map((photo) => [photo.path, photo.signedUrl]));
  const isMine = task.assigned_to === userId && inWork.includes(task.status);
  const openSwap = swaps.data.find(({ status }) => status === "pending");
  const eligibleSwap = trip?.data ? [] : roster.filter((member) => member.member_id !== userId && member.state === "available");

  const isCooking = groceriesEnabled && task.category.trim().toLowerCase() === "cooking" && !["approved", "cancelled"].includes(task.status);
  const canList = isCooking && (task.assigned_to === userId || membership.adminView);
  const shoppingWork = buyer?.data as { task_id: string; assignee: string | null } | null | undefined;
  const onDuty = shoppingWork?.assignee;
  const groceries = requested?.data ?? [];
  const pendingShopping = isMine && shoppingWork?.task_id === taskId
    ? await client.from("grocery_items").select("id", { count: "exact", head: true }).eq("household_id", id).eq("state", "pending") : null;
  if (pendingShopping?.error) throw new Error("Could not load the shopping list.");
  const needsTrip = Boolean(pendingShopping?.count);
  const owner = task.assigned_to ? roster.find((member) => member.member_id === task.assigned_to) : undefined;
  return (
    <>
      <PageHead title={task.name} back={{ href: `/dashboard/chores?date=${task.scheduled_on}#chore-${taskId}`, label: "Chores" }}
        sub={task.description || undefined} />
      <div className="chore-facts">
        <StatusChip status={task.status} />
        <time className="text-sm" dateTime={task.due_at}>Due {zoneFormats(membership.time_zone).when(task.due_at)}</time>
        {contributionsEnabled && <Tally count={task.effort_points} />}
        {owner ? <span className="row-main text-sm font-semibold"><Avatar name={owner.display_name} id={owner.member_id} size={26} />{owner.display_name}{owner.member_id === userId ? " (you)" : ""}</span>
          : <span className="muted text-sm">Nobody assigned yet</span>}
      </div>
      <div className="split split-even">
        <div className="stack">
          {isMine && (
            <section className="panel">
              <h2 className="section-title mb-3">Your work</h2>
              <div className="mb-4 grid gap-2 sm:grid-cols-2">
                {["assigned", "reassigned"].includes(task.status) && <ActionForm action={advanceChore.bind(null, id, taskId, "accepted")} label="Accept chore">{null}</ActionForm>}
                {task.status !== "in_progress" && <ActionForm action={advanceChore.bind(null, id, taskId, "in_progress")} label="Start chore" secondary>{null}</ActionForm>}
              </div>
              {needsTrip ? <Link className="button" href="/dashboard/groceries">Open shopping list</Link> : <ActionForm action={submitChore.bind(null, id, taskId)} label={task.status === "rejected" ? "Resubmit for review" : "Mark as done"}>
                <label className="field">Notes (optional)<textarea name="notes" rows={3} maxLength={1000} /></label>
                <label className="field">Completion photo{task.evidence_required ? " (required)" : " (optional)"}
                  <input name="photo" type="file" accept="image/jpeg,image/png,image/webp" required={task.evidence_required} />
                </label>
              </ActionForm>}
            </section>
          )}
          {isCooking && (canList || groceries.length > 0) && (
            <section className="panel">
              <h2 className="section-title mb-1">Groceries for this meal</h2>
              <p className="muted mb-3 text-sm">{onDuty
                ? `${onDuty === userId ? "You are" : `${name(onDuty)} is`} buying groceries. The list goes straight to ${onDuty === userId ? "your shopping list" : "them"} as a notification.`
                : "Nobody is assigned to buy groceries right now, so the whole household is told when you send a list."}</p>
              {groceries.length > 0 && (
                <ul className="mb-3 space-y-1 text-sm">
                  {groceries.map((item) => (
                    <li key={item.id} className="flex justify-between gap-3">
                      <span>{item.name} · {item.quantity} {item.unit}</span>
                      <span className="muted">{item.state === "purchased" ? "Bought" : item.picked_at ? "In the basket" : "To buy"}</span>
                    </li>
                  ))}
                </ul>
              )}
              {canList && (
                <ActionForm action={requestChoreGroceries.bind(null, id, taskId)} label="Send to the buyer"><CookGroceryFields /></ActionForm>
              )}
            </section>
          )}
          {(openSwap || (isMine && eligibleSwap.length > 0) || swaps.data.length > 0) && (
            <section className="panel">
              <h2 className="section-title mb-3">Swaps</h2>
              {openSwap && (
                <div className="tone-warn mb-3 rounded-xl p-3">
                  <p className="mb-2 text-sm font-semibold">{name(openSwap.requested_by)} asked {name(openSwap.requested_from)} to take this chore.</p>
                  <div className="grid gap-2 sm:grid-cols-2">
                    {openSwap.requested_from === userId && <ActionForm action={resolveSwap.bind(null, id, taskId, openSwap.id, true)} label="Accept swap">{null}</ActionForm>}
                    {[openSwap.requested_by, openSwap.requested_from].includes(userId) &&
                      <ActionForm action={resolveSwap.bind(null, id, taskId, openSwap.id, false)} label={openSwap.requested_by === userId ? "Withdraw" : "Decline"} secondary>{null}</ActionForm>}
                  </div>
                </div>
              )}
              {!openSwap && isMine && eligibleSwap.length > 0 && (
                <details className="disclosure">
                  <summary className="disclosure-bar">Ask a roommate to swap</summary>
                  <div className="disclosure-body">
                    <ActionForm action={requestSwap.bind(null, id, taskId)} label="Send swap request">
                      <label className="field">Roommate
                        <select name="recipient" required defaultValue="">
                          <option value="" disabled>Choose a roommate</option>
                          {eligibleSwap.map((member) => <option key={member.member_id} value={member.member_id}>{member.display_name}</option>)}
                        </select>
                      </label>
                    </ActionForm>
                  </div>
                </details>
              )}
              <ul className="mt-2 space-y-1">
                {swaps.data.filter(({ status }) => status !== "pending").map((swap) => (
                  <li key={swap.id} className="muted text-sm">{name(swap.requested_by)} → {name(swap.requested_from)} · {swap.status}</li>
                ))}
              </ul>
            </section>
          )}
        </div>
        <section className="panel">
          <h2 className="section-title mb-3">Completion reviews</h2>
          {reviews.data.length === 0 && <p className="muted text-sm">Nobody has marked this chore as done yet.</p>}
          <ul className="rows">
            {reviews.data.map((review) => {
              const votes = review.chore_votes;
              const photo = photoLinks.get(review.evidence_path);
              const active = new Set(roster.map(({ member_id }) => member_id));
              const needed = review.verification_mode === "single" ? 1 : Math.floor(roster.filter(({ member_id }) => member_id !== review.submitted_by).length / 2) + 1;
              const approvals = votes.filter(({ decision, reviewer_id }) => decision === "approve" && active.has(reviewer_id)).length;
              return (
                <li key={review.id}>
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <h3 className="font-semibold">Round {review.round}</h3>
                    <span className={`chip ${review.state === "approved" ? "chip-ok" : review.state === "pending" ? "chip-info" : "chip-bad"}`}>{review.state}</span>
                  </div>
                  <p className="row-meta">Submitted by {name(review.submitted_by)}{review.state === "pending" && ` · ${approvals} of ${needed} approvals`}</p>
                  {review.notes && <p className="my-2 text-sm whitespace-pre-wrap">{review.notes}</p>}
                  {photo && <a className="text-link text-sm" href={photo}>Download completion photo</a>}
                  {votes.length > 0 && (
                    <ul className="my-2 space-y-1 text-sm">
                      {votes.map((entry) => <li key={entry.reviewer_id}><span className="font-semibold">{name(entry.reviewer_id)}</span> · {entry.decision === "approve" ? "approved" : "asked for rework"}{entry.reason && ` · ${entry.reason}`}</li>)}
                    </ul>
                  )}
                  {review.state === "pending" && userId !== review.submitted_by && !votes.some(({ reviewer_id }) => reviewer_id === userId) && (
                    <div className="mt-3">
                      <ActionForm action={vote.bind(null, id, taskId, review.id)} label="Save vote">
                        <label className="field">Your decision
                          <select name="decision"><option value="approve">Approve</option><option value="reject">Request rework</option></select>
                        </label>
                        <label className="field">Reason (needed for rework)<textarea name="reason" rows={2} maxLength={500} /></label>
                      </ActionForm>
                    </div>
                  )}
                </li>
              );
            })}
          </ul>
        </section>
      </div>
    </>
  );
}
