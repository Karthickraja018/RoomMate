"use client";

import { removePushSubscription, savePushSubscription } from "@/app/dashboard/push/actions";

// Hosting dashboards sometimes keep stray quotes or line breaks when a value is pasted in.
export const vapidPublicKey = process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY?.trim().replace(/^["']|["']$/g, "");

export function pushSupported() {
  return typeof window !== "undefined" && "serviceWorker" in navigator && "PushManager" in window && "Notification" in window;
}

export function isApplePhone() {
  return typeof navigator !== "undefined" && /iphone|ipad|ipod/i.test(navigator.userAgent);
}

export function isBrave() {
  return typeof navigator !== "undefined" && "brave" in navigator;
}

function applicationServerKey(key: string) {
  const padded = (key + "=".repeat((4 - (key.length % 4)) % 4)).replaceAll("-", "+").replaceAll("_", "/");
  return Uint8Array.from(atob(padded), (char) => char.charCodeAt(0));
}

/** Subscribing needs a worker that is already active, so wait for it instead of trusting a half-installed one. */
async function registration() {
  await navigator.serviceWorker.register("/sw.js", { scope: "/" });
  return navigator.serviceWorker.ready;
}

export async function currentSubscription() {
  if (!pushSupported()) return null;
  const found = await navigator.serviceWorker.getRegistration("/");
  return (await found?.pushManager.getSubscription()) ?? null;
}

/** Tells the server that this browser belongs to whoever is signed in now. */
export async function syncSubscription(subscription: PushSubscription) {
  const { keys } = subscription.toJSON();
  if (!keys?.p256dh || !keys.auth) return false;
  const result = await savePushSubscription({
    endpoint: subscription.endpoint, p256dh: keys.p256dh, auth: keys.auth, agent: navigator.userAgent.slice(0, 300),
  });
  return !result.error;
}

export type EnableResult = "on" | "denied" | "failed" | "push-service" | "not-saved";

export async function enablePush(): Promise<EnableResult> {
  if (!pushSupported() || !vapidPublicKey) return "failed";
  const permission = await Notification.requestPermission();
  if (permission !== "granted") return "denied";
  let subscription: PushSubscription;
  try {
    const worker = await registration();
    subscription = (await worker.pushManager.getSubscription())
      ?? (await worker.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: applicationServerKey(vapidPublicKey) }));
  } catch (error) {
    console.error("Push subscription failed", error);
    // The browser could not reach its push service. Brave ships with that switched off.
    return (error as Error).name === "AbortError" ? "push-service" : "failed";
  }
  try {
    return (await syncSubscription(subscription)) ? "on" : "not-saved";
  } catch (error) {
    console.error("Saving the push subscription failed", error);
    return "not-saved";
  }
}

/** Stops this device from receiving this account's notifications. */
export async function detachDevice(unsubscribeBrowser = false) {
  const subscription = await currentSubscription();
  if (!subscription) return;
  await removePushSubscription(subscription.endpoint).catch(() => undefined);
  if (unsubscribeBrowser) await subscription.unsubscribe().catch(() => undefined);
}
