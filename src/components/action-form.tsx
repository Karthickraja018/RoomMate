"use client";

import { useActionState, type ReactNode } from "react";
import type { ActionResult } from "@/lib/action-result";

type Props = {
  action: (previous: ActionResult, form: FormData) => Promise<ActionResult>;
  children: ReactNode;
  label: string;
  secondary?: boolean;
};

export function ActionForm({ action, children, label, secondary }: Props) {
  const [state, submit, pending] = useActionState(action, {});

  return (
    <form action={submit} className="grid items-start gap-3">
      {children}
      {state.error && <p role="alert" className="feedback feedback-error">{state.error}</p>}
      {state.message && <p role="status" className="feedback">{state.message}</p>}
      <button disabled={pending} className={secondary ? "button button-secondary justify-self-start" : "button justify-self-start"}>
        {pending ? "Working…" : label}
      </button>
    </form>
  );
}
