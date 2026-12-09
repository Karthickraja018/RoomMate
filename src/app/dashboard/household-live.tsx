"use client";

import { createBrowserClient } from "@supabase/ssr";
import { usePathname, useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import type { NoticePreferences } from "@/lib/notification-preferences";
import { supabaseConfig } from "@/lib/supabase/config";

function inQuietHours(preferences: NoticePreferences, zone: string) {
  if (!preferences.quiet_start || !preferences.quiet_end) return false;
  const parts = new Intl.DateTimeFormat("en-GB", { timeZone: zone, hour: "2-digit", minute: "2-digit", hourCycle: "h23" })
    .formatToParts(new Date());
  const clock = `${parts.find((part) => part.type === "hour")?.value}:${parts.find((part) => part.type === "minute")?.value}`;
  const start = preferences.quiet_start.slice(0, 5);
  const end = preferences.quiet_end.slice(0, 5);
  return start < end ? clock >= start && clock < end : clock >= start || clock < end;
}

function chime(context: AudioContext) {
  const start = context.currentTime;
  const volume = context.createGain();
  const oscillator = context.createOscillator();
  volume.gain.setValueAtTime(0.08, start);
  volume.gain.exponentialRampToValueAtTime(0.001, start + 0.23);
  oscillator.frequency.setValueAtTime(660, start);
  oscillator.frequency.setValueAtTime(880, start + 0.11);
  oscillator.connect(volume);
  volume.connect(context.destination);
  oscillator.start(start);
  oscillator.stop(start + 0.24);
}

export function HouseholdLive({ member, household, preferences, zone }: {
  member: string; household: string; preferences: NoticePreferences; zone: string;
}) {
  const router = useRouter();
  const pathname = usePathname();
  const [enabled, setEnabled] = useState(false);
  const audio = useRef<AudioContext | null>(null);
  const lastSound = useRef(0);
  const { sound, quiet_start, quiet_end, cooldown_minutes, tone } = preferences;

  useEffect(() => {
    const config = supabaseConfig();
    if (!config) return;
    const client = createBrowserClient(config.url, config.key);
    let timer: ReturnType<typeof setTimeout> | undefined;
    const channel = client.channel(`roommate-inbox-${household}`).on("postgres_changes", {
      event: "INSERT", schema: "public", table: "chore_notifications", filter: `recipient_id=eq.${member}`,
    }, (notice) => {
      if (notice.new.household_id !== household) return;
      clearTimeout(timer);
      timer = setTimeout(() => router.refresh(), 250);
      const context = audio.current;
      if (!sound || context?.state !== "running" || Date.now() - lastSound.current < cooldown_minutes * 60_000
        || inQuietHours({ sound, quiet_start, quiet_end, cooldown_minutes, tone }, zone)) return;
      lastSound.current = Date.now();
      chime(context);
    }).subscribe();
    return () => {
      clearTimeout(timer);
      void client.removeChannel(channel);
    };
  }, [household, member, router, sound, quiet_start, quiet_end, cooldown_minutes, tone, zone]);

  async function enable() {
    try {
      audio.current ??= new AudioContext();
      await audio.current.resume();
      setEnabled(audio.current.state === "running");
    } catch {
      setEnabled(false);
    }
  }

  if (!sound || pathname !== "/dashboard/inbox") return null;
  return <button type="button" className="button button-secondary" disabled={enabled} onClick={enable}>
    {enabled ? "Sound enabled in this tab" : "Enable sound in this tab"}
  </button>;
}
