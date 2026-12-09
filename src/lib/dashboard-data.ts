import type { createClient } from "@/lib/supabase/server";

type Client = Awaited<ReturnType<typeof createClient>>;

export async function householdMembers(client: Client, householdId: string) {
  const { data, error } = await client.from("household_members").select("user_id,active,profiles(display_name)")
    .eq("household_id", householdId).order("joined_at");
  if (error) throw new Error("Could not load roommates.");
  return data.map((member) => {
    const profile = Array.isArray(member.profiles) ? member.profiles[0] : member.profiles;
    return { id: member.user_id as string, active: member.active as boolean, name: profile?.display_name as string ?? "Roommate" };
  });
}
