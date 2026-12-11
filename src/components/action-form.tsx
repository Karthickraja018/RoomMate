"use client";

import { Check, Copy, MessageCircle } from "lucide-react";
import { useActionState, useContext, useEffect, useRef, useState, type ReactNode } from "react";
import { ModalContext, TOAST_EVENT } from "@/components/modal";
import type { ActionResult } from "@/lib/action-result";

type Props = {
  action: (previous: ActionResult, form: FormData) => Promise<ActionResult>;
  children: ReactNode;
  label: string;
  secondary?: boolean;
  danger?: boolean;
  small?: boolean;
  /** Show the success message as a brief toast, for buttons that are not inside a popup. */
  toast?: boolean;
};

function CopyLink({ link }: { link: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <div className="feedback feedback-ok grid gap-2" role="status">
      <p className="font-semibold">Invitation link ready. Send it to your roommate.</p>
      <input readOnly value={link} aria-label="Invitation link" onFocus={(event) => event.currentTarget.select()}
        className="w-full rounded-lg border border-[var(--line-strong)] bg-white px-3 py-2 text-sm" />
      <button type="button" className="button button-secondary button-small justify-self-start" onClick={async () => {
        try { await navigator.clipboard.writeText(link); setCopied(true); } catch { setCopied(false); }
      }}>
        {copied ? <Check size={16} aria-hidden="true" /> : <Copy size={16} aria-hidden="true" />}{copied ? "Copied" : "Copy link"}
      </button>
      <a className="button button-small justify-self-start" target="_blank" rel="noreferrer"
        href={`https://wa.me/?text=${encodeURIComponent(`Join our flat on RoomMate: ${link}`)}`}>
        <MessageCircle size={16} aria-hidden="true" />Share on WhatsApp
      </a>
      <p className="hint">The link works once and expires in seven days.</p>
    </div>
  );
}

export function ActionForm({ action, children, label, secondary, danger, small, toast }: Props) {
  const [state, submit, pending] = useActionState(action, {});
  const errorNote = useRef<HTMLParagraphElement>(null);
  const modal = useContext(ModalContext);
  const saved = state.message && !/^https?:\/\//.test(state.message) ? state.message : null;
  // Inside a popup, a successful save closes it and shows a toast instead of an inline note.
  useEffect(() => {
    if (!saved) return;
    if (modal) modal.done(saved);
    else if (toast) window.dispatchEvent(new CustomEvent(TOAST_EVENT, { detail: saved }));
  }, [saved, state, modal, toast]);
  useEffect(() => {
    if (state.error) errorNote.current?.focus();
  }, [state]);
  const tone = danger ? " button-danger" : secondary ? " button-secondary" : "";

  return (
    <form action={submit} className="grid items-start gap-3" aria-busy={pending}>
      {children}
      {state.error && <p role="alert" tabIndex={-1} ref={errorNote} className="feedback feedback-error">{state.error}</p>}
      {state.message && !(modal && saved) && !(toast && saved) && (/^https?:\/\//.test(state.message) ? <CopyLink link={state.message} /> : <p role="status" className="feedback feedback-ok">{state.message}</p>)}
      <div className="form-actions">
        <button disabled={pending} className={`button${tone}${small ? " button-small" : ""}`}>
          {pending ? "Working…" : label}
        </button>
      </div>
    </form>
  );
}
