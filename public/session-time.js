const civilClock = new Intl.DateTimeFormat("en-CA", {
  timeZone: "America/New_York", year: "numeric", month: "2-digit", day: "2-digit",
  hour: "2-digit", minute: "2-digit", hourCycle: "h23",
});
export function eastern(clock = new Date()) {
  const parts = Object.fromEntries(civilClock.formatToParts(clock).map(p => [p.type, p.value]));
  return { date: [parts.year, parts.month, parts.day].join("-"), minute: Number(parts.hour) * 60 + Number(parts.minute) };
}
// The quote provider's actual regular-session window handles holidays and early closes.
export function regularHours(now) {
  const { date, minute } = eastern(now);
  const weekday = new Date(date + "T12:00:00Z").getUTCDay();
  return weekday > 0 && weekday < 6 && minute >= 570 && minute < 960;
}
