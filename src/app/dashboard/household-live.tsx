"use client";

import { createBrowserClient } from "@supabase/ssr";
import { usePathname, useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { TOAST_EVENT } from "@/components/modal";
import { titles } from "@/lib/notice-text";
import { inQuietHours, type NoticePreferences } from "@/lib/notification-preferences";
import { supabaseConfig } from "@/lib/supabase/config";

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
    function scheduleRefresh() {
      clearTimeout(timer);
      timer = setTimeout(() => router.refresh(), 250);
    }
    const channel = client.channel(`roommate-inbox-${household}`).on("postgres_changes", {
      event: "UPDATE", schema: "public", table: "households", filter: `id=eq.${household}`,
    }, scheduleRefresh).on("postgres_changes", {
      event: "INSERT", schema: "public", table: "chore_notifications", filter: `recipient_id=eq.${member}`,
    }, (notice) => {
      if (notice.new.household_id !== household) return;
      scheduleRefresh();
      // Devices with notifications on already show them, so only add the in-app popup where they are off.
      if (document.visibilityState === "visible" && (typeof Notification === "undefined" || Notification.permission !== "granted")) {
        window.dispatchEvent(new CustomEvent(TOAST_EVENT, { detail: titles[notice.new.event_type as string] ?? "New household update" }));
      }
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
