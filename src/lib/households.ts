import { cache } from "react";
import { requireIdentity } from "./auth";

export const starterZones = ["Asia/Kolkata", "UTC", "Asia/Singapore", "Asia/Dubai", "Europe/London", "Europe/Berlin", "America/New_York", "America/Los_Angeles", "Australia/Sydney"];

export const getMembership = cache(async () => {
  const { client, userId } = await requireIdentity();
  const { data, error } = await client.from("household_members")
    .select("household_id, role")
    .eq("user_id", userId)
    .eq("active", true)
    .maybeSingle();
  if (error) throw new Error("Could not load household membership.");
  return data;
});
