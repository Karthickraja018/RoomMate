import { cache } from "react";
import { requireIdentity } from "./auth";

export const starterZones = ["Asia/Kolkata", "UTC", "Asia/Singapore", "Asia/Dubai", "Europe/London", "Europe/Berlin", "America/New_York", "America/Los_Angeles", "Australia/Sydney"];

export const getMembership = cache(async () => {
  const { client, userId } = await requireIdentity();
  const { data, error } = await client.from("household_members")
    .select("household_id, role, households(time_zone)")
    .eq("user_id", userId)
    .eq("active", true)
    .maybeSingle();
  if (error) throw new Error("Could not load household membership.");
  if (!data) return null;
  const household = Array.isArray(data.households) ? data.households[0] : data.households;
  return { household_id: data.household_id as string, role: data.role as string, time_zone: (household?.time_zone as string | undefined) ?? "UTC" };
});
