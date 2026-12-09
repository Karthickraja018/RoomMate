import { randomUUID } from "node:crypto";
import type { createClient } from "@/lib/supabase/server";

type Client = Awaited<ReturnType<typeof createClient>>;
const types = new Map([
  ["image/jpeg", "jpg"], ["image/png", "png"], ["image/webp", "webp"], ["application/pdf", "pdf"],
]);

export async function uploadAttachment(
  client: Client, bucket: "chore-evidence" | "expense-receipts", householdId: string,
  userId: string, entry: FormDataEntryValue | null,
): Promise<{ path: string | null; error?: string }> {
  if (!(entry instanceof File) || !entry.size) return { path: null };
  const extension = types.get(entry.type);
  if (entry.size > 3_000_000 || !extension || (bucket === "chore-evidence" && extension === "pdf")) {
    return { path: null, error: bucket === "chore-evidence"
      ? "Use a JPG, PNG, or WebP photo up to 3 MB."
      : "Use a JPG, PNG, WebP, or PDF receipt up to 3 MB." };
  }
  const path = `${householdId}/${userId}/${randomUUID()}.${extension}`;
  const { error } = await client.storage.from(bucket).upload(path, entry, { contentType: entry.type, cacheControl: "0" });
  if (error) return { path: null, error: "Could not upload the attachment." };
  return { path };
}
