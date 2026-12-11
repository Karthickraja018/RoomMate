import { ActionForm } from "@/components/action-form";
import { Modal } from "@/components/modal";
import { availabilityLabel, type RoommateAvailability } from "@/lib/availability";
import { assignChore, claimReplacement } from "./actions";

export type ReplacementOffer = {
  id: string;
  task_id: string;
  status: string;
  expires_at: string;
  previous_assignee: string;
};

export type AssignmentEvent = {
  id: number;
  task_id: string;
  assignee_id: string;
  method: string;
  assigned_at: string;
};

const assignmentLabels: Record<string, string> = {
  automatic: "Automatic assignment",
  manual: "Assigned by an administrator",
  replacement_claim: "Replacement accepted",
  replacement_fallback: "Automatically reassigned",
  swap: "Transferred by swap",
  grocery_claim: "Shopping chore accepted",
};

type Props = {
  householdId: string;
  choreId: string;
  assigneeId: string | null;
  roster: RoommateAvailability[];
  viewerId: string;
  administrator: boolean;
  offer?: ReplacementOffer;
  history: AssignmentEvent[];
  deadline: Intl.DateTimeFormat;
  checkedAt: number;
};

export function AssignmentControls({ householdId, choreId, assigneeId, roster, viewerId, administrator, offer, history, deadline, checkedAt }: Props) {
  const viewer = roster.find((roommate) => roommate.member_id === viewerId);
  const candidates = roster.filter((roommate) => roommate.member_id !== assigneeId);
  const previousAssignee = roster.find((roommate) => roommate.member_id === offer?.previous_assignee);
  const offerOpen = offer?.status === "open" && Date.parse(offer.expires_at) > checkedAt;
  const canClaim = offer && offerOpen && viewer?.state === "available" && viewerId !== offer.previous_assignee;
  const canAssign = administrator && (!assigneeId || candidates.length > 0);
  if (!offer && !canAssign && history.length === 0) return null;

  return (
    <div className="mt-2 grid gap-1 text-sm">
      {offer && (
        <div className="tone-warn rounded-xl p-3">
          <p className="font-semibold">{offer.status === "escalated" ? "An administrator needs to assign this chore" : "Replacement requested"}</p>
          {previousAssignee && <p className="muted mt-1">Previously assigned to {previousAssignee.display_name}.</p>}
          {offer.status === "open" && (
            <p className="muted mt-1">{offerOpen ? `Offers close ${deadline.format(new Date(offer.expires_at))}.` : "Awaiting automatic assignment."}</p>
          )}
          {canClaim && (
            <div className="mt-3">
              <ActionForm action={claimReplacement.bind(null, householdId, offer.id)} label="Take this chore">{null}</ActionForm>
            </div>
          )}
        </div>
      )}
      {canAssign && (
        <div className="mt-1">
          <Modal label={assigneeId ? "Change assignee" : "Assign to a roommate"} title="Assign this chore" kind="link">
            <ActionForm action={assignChore.bind(null, householdId, choreId)} label="Assign chore">
              <label className="field max-w-xs">Assignee
                <select name="assignee" defaultValue="" required>
                  <option value="" disabled>Choose an assignee</option>
                  {!assigneeId && <option value="automatic">Choose automatically</option>}
                  {candidates.map((roommate) => (
                    <option key={roommate.member_id} value={roommate.member_id} disabled={roommate.state !== "available"}>
                      {roommate.display_name}{roommate.state === "available" ? "" : ` · ${availabilityLabel(roommate.state)}`}
                    </option>
                  ))}
                </select>
              </label>
            </ActionForm>
          </Modal>
        </div>
      )}
      {history.length > 0 && (
        <details className="disclosure disclosure-quiet">
          <summary>Assignment history</summary>
          <ul className="disclosure-body space-y-2">
            {history.map((event) => (
              <li key={event.id}>
                <span className="font-medium">{roster.find((roommate) => roommate.member_id === event.assignee_id)?.display_name ?? "Former roommate"}</span>
                <span className="muted block">{assignmentLabels[event.method] ?? "Assignment"} · {deadline.format(new Date(event.assigned_at))}</span>
              </li>
            ))}
          </ul>
        </details>
      )}
    </div>
  );
}
