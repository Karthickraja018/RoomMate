"use client";

import { Bell, BellOff, Send } from "lucide-react";
import { usePathname } from "next/navigation";
import { useCallback, useEffect, useState, useSyncExternalStore } from "react";
import { sendTestPush } from "@/app/dashboard/push/actions";
import { currentSubscription, detachDevice, enablePush, isApplePhone, isBrave, pushSupported, syncSubscription, vapidPublicKey } from "@/lib/push-client";

type Status = "checking" | "unconfigured" | "unsupported" | "denied" | "off" | "on";

function statusFor(subscription: PushSubscription | null): Status {
  if (!vapidPublicKey) return "unconfigured";
  if (!pushSupported()) return "unsupported";
  if (Notification.permission === "denied") return "denied";
  return Notification.permission === "granted" && subscription ? "on" : "off";
}

function usePushStatus(keepDeviceCurrent: boolean) {
  const [status, setStatus] = useState<Status>("checking");

  const refresh = useCallback(async () => {
    const subscription = await currentSubscription();
    setStatus(statusFor(subscription));
    return subscription;
  }, []);

  useEffect(() => {
    let active = true;
    void (async () => {
      if (vapidPublicKey && pushSupported()) await navigator.serviceWorker.register("/sw.js", { scope: "/" }).catch(() => undefined);
      const subscription = await currentSubscription();
      if (!active) return;
      setStatus(statusFor(subscription));
      // A browser can be shared between accounts, so keep its device tied to whoever is signed in now.
      if (keepDeviceCurrent && subscription && Notification.permission === "granted") await syncSubscription(subscription).catch(() => undefined);
    })();
    return () => { active = false; };
  }, [keepDeviceCurrent]);

  return { status, refresh };
}

/** The full control, shown with the notification settings. */
export function PushSetup() {
  const { status, refresh } = usePushStatus(false);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<{ error?: string; message?: string }>({});

  async function turnOn() {
    setBusy(true); setNote({});
    const result = await enablePush();
    if (result === "denied") setNote({ error: "Notifications are blocked. Allow them for this site in your browser settings, then try again." });
    if (result === "failed") setNote({ error: "Notifications could not be turned on for this device." });
    if (result === "not-saved") setNote({ error: "This device allowed notifications, but RoomMate could not save it. Please try again in a moment." });
    if (result === "push-service") setNote({ error: isBrave()
      ? "Brave blocks push messages by default. Open brave://settings/privacy, turn on “Use Google services for push messaging”, restart Brave, then try again."
      : "This browser could not reach its push service. Check your connection or browser privacy settings, then try again." });
    if (result === "on") setNote({ message: "Notifications are on for this device." });
    await refresh();
    setBusy(false);
  }

  async function turnOff() {
    setBusy(true); setNote({});
    await detachDevice(true);
    setNote({ message: "Notifications are off for this device." });
    await refresh();
    setBusy(false);
  }

  async function test() {
    setBusy(true); setNote({});
    const result = await sendTestPush();
    setNote(result);
    setBusy(false);
  }

  return (
    <section className="grid gap-3" aria-labelledby="push-heading">
      <div>
        <h3 id="push-heading" className="flex items-center gap-2 font-bold"><Bell size={18} aria-hidden="true" />Notifications outside the app</h3>
        <p className="muted mt-1 text-sm">Get updates from your flat on this device, even when RoomMate is closed.</p>
      </div>
      {status === "unconfigured" && <p className="hint">Notifications haven’t been set up on this server yet.</p>}
      {status === "unsupported" && (
        <p className="hint">{isApplePhone()
          ? "On iPhone and iPad, add RoomMate to your Home Screen first, then open it from there to turn notifications on."
          : "This browser can’t show notifications from websites."}</p>
      )}
      {status === "denied" && <p className="hint">Notifications are blocked for this site. Allow them in your browser’s site settings, then come back here.</p>}
      {status === "off" && (
        <div className="form-actions"><button type="button" className="button" disabled={busy} onClick={turnOn}><Bell size={18} aria-hidden="true" />Turn on for this device</button></div>
      )}
      {status === "on" && (
        <div className="flex flex-wrap gap-2">
          <button type="button" className="button button-secondary button-small" disabled={busy} onClick={test}><Send size={16} aria-hidden="true" />Send a test</button>
          <button type="button" className="button button-secondary button-small" disabled={busy} onClick={turnOff}><BellOff size={16} aria-hidden="true" />Turn off</button>
        </div>
      )}
      {status === "on" && <p className="hint">Quiet hours below make these arrive without sound.</p>}
      {note.error && <p role="alert" className="feedback feedback-error">{note.error}</p>}
      {note.message && <p role="status" className="feedback feedback-ok">{note.message}</p>}
    </section>
  );
}

const dismissedKey = "roommate:push-prompt-dismissed";
const dismissedEvent = "roommate:push-prompt";
const onDismissed = (callback: () => void) => {
  window.addEventListener(dismissedEvent, callback);
  return () => window.removeEventListener(dismissedEvent, callback);
};

/** Keep the current device registered across the app and offer setup from Today. */
export function PushPrompt() {
  const pathname = usePathname();
  const { status, refresh } = usePushStatus(true);
  const dismissed = useSyncExternalStore(onDismissed, () => window.localStorage.getItem(dismissedKey) === "1", () => true);
  const [busy, setBusy] = useState(false);

  if (pathname !== "/dashboard" || status !== "off" || dismissed
    || (typeof Notification !== "undefined" && Notification.permission !== "default")) return null;

  function dismiss() {
    window.localStorage.setItem(dismissedKey, "1");
    window.dispatchEvent(new Event(dismissedEvent));
  }

  async function turnOn() {
    setBusy(true);
    await enablePush();
    await refresh();
    setBusy(false);
  }

  return (
    <section className="panel tone-info panel-tint mt-5 flex flex-wrap items-center gap-3" aria-label="Notifications">
      <Bell size={22} aria-hidden="true" />
      <p className="grow text-sm font-semibold">Get updates from your flat on this device, even when RoomMate is closed.</p>
      <div className="flex gap-2">
        <button type="button" className="button button-small" disabled={busy} onClick={turnOn}>Turn on</button>
        <button type="button" className="button button-secondary button-small" onClick={dismiss}>Not now</button>
      </div>
    </section>
  );
}
