import { Check, Circle, MessageCircle } from "lucide-react";
import { ActionForm } from "@/components/action-form";
import { Modal } from "@/components/modal";
import { starterBills, starterChores } from "@/lib/starter-kit";
import { addStarterBills, addStarterChores, createShareLink } from "./actions";

type Props = { householdId: string; members: number; chores: number; bills: number | null; groceriesEnabled: boolean };

/** A short checklist for an administrator setting up a new flat. */
export function SetupPanel({ householdId, members, chores, bills, groceriesEnabled }: Props) {
  const steps = [
    { done: members >= 2, title: "Invite your roommates", detail: "Share a link in your flat’s group chat." },
    { done: chores > 0, title: "Add your usual chores", detail: "Pick from common ones. Turns are shared out fairly." },
    ...(bills === null ? [] : [{ done: bills > 0, title: "Add your monthly bills", detail: "Set up reminders for rent, wifi, and more." }]),
  ];
  if (steps.every((step) => step.done)) return null;
  return (
    <section className="panel">
      <div className="section-head">
        <h2 className="section-title">Set up your home</h2>
        <span className="chip">{steps.filter((step) => step.done).length} of {steps.length} done</span>
      </div>
      <ol className="grid gap-3">
        {steps.map((step, index) => (
          <li key={step.title} className="flex items-start gap-3">
            {step.done ? <Check size={20} className="mt-0.5 shrink-0" aria-label="Done" /> : <Circle size={20} className="muted mt-0.5 shrink-0" aria-hidden="true" />}
            <span className="grow">
              <span className="row-title block">{step.title}</span>
              <span className="row-meta block">{step.detail}</span>
              {!step.done && index === 0 && (
                <span className="mt-2 block">
                  <Modal label="Invite" title="Invite a roommate" small icon={<MessageCircle size={16} aria-hidden="true" />}>
                    <ActionForm action={createShareLink.bind(null, householdId)} label="Get an invitation link">
                      <p className="hint">Make a link and send it on WhatsApp or any chat app. No email needed.</p>
                    </ActionForm>
                  </Modal>
                </span>
              )}
              {!step.done && index === 1 && (
                <span className="mt-2 block">
                  <Modal label="Choose chores" title="Starter chores" small>
                    <ActionForm action={addStarterChores.bind(null, householdId)} label="Add chores">
                      <fieldset className="fieldset">
                        <legend>Tick the ones you need</legend>
                        {starterChores.filter((chore) => groceriesEnabled || chore.key !== "groceries").map((chore) => (
                          <label className="check" key={chore.key}>
                            <input type="checkbox" name="chore" value={chore.key} defaultChecked />
                            <span>{chore.name}<span className="hint block">{chore.note}</span></span>
                          </label>
                        ))}
                      </fieldset>
                      <p className="hint">You can edit or remove any of them later on the Chores page.</p>
                    </ActionForm>
                  </Modal>
                </span>
              )}
              {!step.done && index === 2 && (
                <span className="mt-2 block">
                  <Modal label="Choose bills" title="Monthly bills" small>
                    <ActionForm action={addStarterBills.bind(null, householdId)} label="Add bills">
                      <p className="hint">You pay these and everyone shares them. Leave the amount blank for bills that change, like electricity, and you will be reminded to add the figure.</p>
                      {starterBills.map((bill) => (
                        <div key={bill.key} className="grid grid-cols-[1fr_6.5rem_4.5rem] items-end gap-2">
                          <label className="check"><input type="checkbox" name="bill" value={bill.key} defaultChecked={bill.key === "rent" || bill.key === "wifi"} />{bill.name}</label>
                          <label className="field">Amount ₹<input name={`amount-${bill.key}`} inputMode="decimal" placeholder={bill.fixed ? "Amount" : "Varies"} /></label>
                          <label className="field">Due day<input name={`day-${bill.key}`} type="number" min={1} max={28} defaultValue={bill.day} /></label>
                        </div>
                      ))}
                    </ActionForm>
                  </Modal>
                </span>
              )}
            </span>
          </li>
        ))}
      </ol>
    </section>
  );
}
