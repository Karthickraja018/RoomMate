import { cache } from "react";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { requireIdentity } from "./auth";
import { isHouseholdFeature, type HouseholdFeature } from "./household-features";

export const starterZones = ["Asia/Kolkata", "UTC", "Asia/Singapore", "Asia/Dubai", "Europe/London", "Europe/Berlin", "America/New_York", "America/Los_Angeles", "Australia/Sydney"];
export const memberViewCookie = "roommate-member-view";

export const getMembership = cache(async () => {
  const { client, userId } = await requireIdentity();
  const { data, error } = await client.from("household_members")
    .select("household_id, role, households(name, time_zone, disabled_features)")
    .eq("user_id", userId)
    .eq("active", true)
    .maybeSingle();
  if (error) throw new Error("Could not load household membership.");
  if (!data) return null;
  const household = Array.isArray(data.households) ? data.households[0] : data.households;
  if (!household) throw new Error("Could not load household.");
  const isAdmin = data.role === "admin";
  const memberView = isAdmin && (await cookies()).get(memberViewCookie)?.value === `${data.household_id}.${userId}`;
  return {
    household_id: data.household_id, role: data.role, name: household.name, time_zone: household.time_zone,
    isAdmin, adminView: isAdmin && !memberView, disabledFeatures: (household.disabled_features ?? []).filter(isHouseholdFeature) as HouseholdFeature[],
  };
});

export async function requireHouseholdFeature(feature: HouseholdFeature) {
  const membership = await getMembership();
  if (!membership) redirect("/dashboard");
  if (membership.disabledFeatures.includes(feature)) redirect(`/dashboard/more?disabled=${feature}`);
  return membership;
}
