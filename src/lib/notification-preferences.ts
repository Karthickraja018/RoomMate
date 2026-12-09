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
