/** Date helpers that always use the household's time zone. */
export function zoneFormats(zone: string) {
  const day = new Intl.DateTimeFormat("en-CA", { timeZone: zone, dateStyle: "short" });
  const time = new Intl.DateTimeFormat("en-IN", { timeZone: zone, hour: "numeric", minute: "2-digit" });
  const short = new Intl.DateTimeFormat("en-IN", { timeZone: zone, weekday: "short", day: "numeric", month: "short", hour: "numeric", minute: "2-digit" });
  const long = new Intl.DateTimeFormat("en-IN", { timeZone: zone, dateStyle: "medium", timeStyle: "short" });
  const heading = new Intl.DateTimeFormat("en-IN", { timeZone: zone, weekday: "long", day: "numeric", month: "long" });
  const hour = new Intl.DateTimeFormat("en-GB", { timeZone: zone, hour: "2-digit", hourCycle: "h23" });
  const now = new Date();
  const today = day.format(now);
  return {
    today, long, heading: heading.format(now),
    greeting: Number(hour.format(now)) < 12 ? "Good morning" : Number(hour.format(now)) < 17 ? "Good afternoon" : "Good evening",
    when(iso: string) {
      const date = new Date(iso);
      return day.format(date) === today ? `Today, ${time.format(date)}` : short.format(date);
    },
  };
}
