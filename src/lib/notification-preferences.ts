export type NoticePreferences = {
  tone: "plain" | "playful" | "bold";
  sound: boolean;
  quiet_start: string | null;
  quiet_end: string | null;
  cooldown_minutes: number;
};

export const defaultNoticePreferences: NoticePreferences = {
  tone: "plain", sound: false, quiet_start: null, quiet_end: null, cooldown_minutes: 5,
};

/** True when the current time in the household's time zone falls inside the member's quiet hours. */
export function inQuietHours(preferences: NoticePreferences, zone: string) {
  if (!preferences.quiet_start || !preferences.quiet_end) return false;
  const parts = new Intl.DateTimeFormat("en-GB", { timeZone: zone, hour: "2-digit", minute: "2-digit", hourCycle: "h23" })
    .formatToParts(new Date());
  const clock = `${parts.find((part) => part.type === "hour")?.value}:${parts.find((part) => part.type === "minute")?.value}`;
  const start = preferences.quiet_start.slice(0, 5);
  const end = preferences.quiet_end.slice(0, 5);
  return start < end ? clock >= start && clock < end : clock >= start || clock < end;
}
