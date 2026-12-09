"use client";

import { X } from "lucide-react";
import { createContext, useCallback, useEffect, useId, useMemo, useRef, useState, type ReactNode } from "react";

export const TOAST_EVENT = "roommate:toast";

/** Lets a form inside a popup close it, and show a toast, once it has saved. */
export const ModalContext = createContext<{ done: (message?: string) => void } | null>(null);

type Props = {
  /** Text on the button that opens the popup. */
  label: string;
  /** Heading inside the popup. Defaults to the button label. */
  title?: string;
  icon?: ReactNode;
  kind?: "primary" | "secondary" | "link";
  small?: boolean;
  /** Open on first render, e.g. when arriving from a quick-add link. */
  defaultOpen?: boolean;
  children: ReactNode;
};

const kinds = { primary: "button", secondary: "button button-secondary", link: "text-link font-semibold" };

export function Modal({ label, title, icon, kind = "secondary", small, defaultOpen, children }: Props) {
  const [open, setOpen] = useState(Boolean(defaultOpen));
  const dialog = useRef<HTMLDialogElement>(null);
  const pressedBackdrop = useRef(false);
  const arrivedOpen = useRef(Boolean(defaultOpen));
  const titleId = useId();

  useEffect(() => {
    const element = dialog.current;
    if (!open || !element || element.open) return;
    element.showModal();
    element.querySelector<HTMLElement>("form input:is([type=text],[type=email],:not([type])), form textarea")?.focus();
  }, [open]);

  const done = useCallback((message?: string) => {
    if (message) window.dispatchEvent(new CustomEvent(TOAST_EVENT, { detail: message }));
    dialog.current?.close();
  }, []);
  const api = useMemo(() => ({ done }), [done]);

  function closed() {
    setOpen(false);
    if (arrivedOpen.current) {
      // Drop ?add=1 so refreshing the page does not reopen the popup.
      arrivedOpen.current = false;
      const url = new URL(window.location.href);
      if (url.searchParams.has("add")) {
        url.searchParams.delete("add");
        window.history.replaceState(null, "", url);
      }
    }
  }

  return (
    <>
      <button type="button" className={`${kinds[kind]}${small && kind !== "link" ? " button-small" : ""}`} onClick={() => setOpen(true)}>
        {icon}{label}
      </button>
      <dialog
        ref={dialog}
        className="modal"
        aria-labelledby={titleId}
        onClose={closed}
        onMouseDown={(event) => { pressedBackdrop.current = event.target === event.currentTarget; }}
        onClick={(event) => { if (pressedBackdrop.current && event.target === event.currentTarget) event.currentTarget.close(); }}
      >
        {open && (
          <ModalContext.Provider value={api}>
            <div className="modal-card">
              <header className="modal-head">
                <h2 id={titleId} className="section-title">{title ?? label}</h2>
                <button type="button" className="icon-btn" aria-label="Close" onClick={() => dialog.current?.close()}><X size={20} aria-hidden="true" /></button>
              </header>
              <div className="modal-body">{children}</div>
            </div>
          </ModalContext.Provider>
        )}
      </dialog>
    </>
  );
}
