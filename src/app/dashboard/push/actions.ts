"use server";

import { z } from "zod";
import type { ActionResult } from "@/lib/action-result";
import { requireIdentity } from "@/lib/auth";
import { pushConfigured, sendPush } from "@/lib/push";

const device = z.object({
  endpoint: z.url().startsWith("https://").max(2048),
  p256dh: z.string().min(20).max(200),
  auth: z.string().min(10).max(100),
  agent: z.string().max(300).optional(),
});

export async function savePushSubscription(input: z.input<typeof device>): Promise<ActionResult> {
  const parsed = device.safeParse(input);
  if (!parsed.success) return { error: "This device could not be registered for notifications." };
  const { client } = await requireIdentity();
  const { error } = await client.rpc("save_push_subscription", {
    device_endpoint: parsed.data.endpoint, device_p256dh: parsed.data.p256dh, device_auth: parsed.data.auth,
    device_agent: parsed.data.agent ?? "",
  });
  if (error) return { error: "This device could not be registered for notifications." };
  return { message: "Notifications are on for this device." };
}

export async function removePushSubscription(endpoint: string): Promise<ActionResult> {
  const parsed = z.url().max(2048).safeParse(endpoint);
  if (!parsed.success) return { error: "Unknown device." };
  const { client } = await requireIdentity();
  const { error } = await client.rpc("remove_push_subscription", { device_endpoint: parsed.data });
  return error ? { error: "Notifications could not be turned off." } : { message: "Notifications are off for this device." };
}

export async function sendTestPush(): Promise<ActionResult> {
  if (!pushConfigured()) return { error: "Notifications aren’t set up on this server yet." };
  const { client } = await requireIdentity();
  const devices = await client.from("push_subscriptions").select("endpoint, p256dh, auth");
  if (devices.error) return { error: "Could not look up your devices." };
  if (!devices.data.length) return { error: "No device is turned on yet. Turn notifications on first." };

  const results = await Promise.all(devices.data.map(async (entry) => ({
    entry,
    result: await sendPush(entry, {
      title: "RoomMate notifications are on", body: "Chore and payment updates will appear here.",
      url: "/dashboard/inbox", tag: "roommate-test", always: true,
    }),
  })));
  for (const { entry, result } of results) {
    if (result === "gone") await client.rpc("remove_push_subscription", { device_endpoint: entry.endpoint });
  }
  const sent = results.filter(({ result }) => result === "sent").length;
  return sent ? { message: `Test sent to ${sent} device${sent === 1 ? "" : "s"}.` } : { error: "The test could not be delivered. Turn notifications off and on again." };
}
