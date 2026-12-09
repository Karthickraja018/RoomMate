"use client";

import { Check } from "lucide-react";
import { useEffect, useState } from "react";
import { TOAST_EVENT } from "@/components/modal";

/** Brief confirmation shown after a popup form saves. */
export function Toaster() {
  const [message, setMessage] = useState<string | null>(null);

  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const show = (event: Event) => {
      setMessage((event as CustomEvent<string>).detail);
      clearTimeout(timer);
      timer = setTimeout(() => setMessage(null), 3500);
    };
    window.addEventListener(TOAST_EVENT, show);
    return () => { window.removeEventListener(TOAST_EVENT, show); clearTimeout(timer); };
  }, []);

  if (!message) return null;
  return <div role="status" aria-live="polite" className="toast"><Check size={18} aria-hidden="true" />{message}</div>;
}
