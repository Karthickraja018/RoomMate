import * as webpush from "web-push";

export type PushPayload = {
  title: string;
  body: string;
  /** Where tapping the notification goes, as a path inside the app. */
  url: string;
  /** A repeat with the same tag replaces the earlier notification instead of stacking. */
  tag: string;
  /** Deliver without sound or vibration, for quiet hours. */
  silent?: boolean;
  /** Show even while the app is open and focused. */
  always?: boolean;
};

export type PushTarget = { endpoint: string; p256dh: string; auth: string };

export function pushConfigured() {
  return Boolean(process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY && process.env.VAPID_PRIVATE_KEY && process.env.VAPID_SUBJECT);
}

/** "gone" means the device unsubscribed or the browser dropped it, so the subscription should be deleted. */
export async function sendPush(target: PushTarget, payload: PushPayload): Promise<"sent" | "gone" | "failed"> {
  if (!pushConfigured()) return "failed";
  try {
    await webpush.sendNotification(
      { endpoint: target.endpoint, keys: { p256dh: target.p256dh, auth: target.auth } },
      JSON.stringify(payload),
      {
        TTL: 60 * 60 * 12,
        urgency: payload.silent ? "low" : "high",
        vapidDetails: {
          subject: process.env.VAPID_SUBJECT!,
          publicKey: process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY!,
          privateKey: process.env.VAPID_PRIVATE_KEY!,
        },
      },
    );
    return "sent";
  } catch (error) {
    const status = (error as { statusCode?: number }).statusCode;
    return status === 404 || status === 410 ? "gone" : "failed";
  }
}
