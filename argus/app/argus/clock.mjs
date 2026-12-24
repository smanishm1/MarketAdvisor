const civil = new Intl.DateTimeFormat("en-CA", { timeZone: "America/New_York", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23" });
export function eastern(clock = new Date()) {
  const p = Object.fromEntries(civil.formatToParts(clock).map(x => [x.type, x.value]));
  return { date: `${p.year}-${p.month}-${p.day}`, minute: Number(p.hour) * 60 + Number(p.minute) };
}
export const weekday = date => new Date(date + "T12:00:00Z").getUTCDay();
export const shiftDate = (date, days) => new Date(Date.parse(date + "T12:00:00Z") + days * 86400000).toISOString().slice(0, 10);
export const isWeekend = date => [0, 6].includes(weekday(date));
// Regular full-day NYSE closures, worked out by rule so no yearly list is needed. One-off closures are not covered.
const closures = new Map();
function holidaysIn(year) {
  if (closures.has(year)) return closures.get(year);
  const day = (m, d) => `${year}-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
  const nth = (m, wd, n) => { const first = day(m, 1); return shiftDate(first, (wd - weekday(first) + 7) % 7 + (n - 1) * 7); };
  const observed = d => weekday(d) === 6 ? shiftDate(d, -1) : weekday(d) === 0 ? shiftDate(d, 1) : d;
  // Easter Sunday (Gregorian computus); the market closes two days earlier, on Good Friday.
  const a = year % 19, b = Math.floor(year / 100), c = year % 100, h = (19 * a + b - Math.floor(b / 4) - Math.floor((b - Math.floor((b + 8) / 25) + 1) / 3) + 15) % 30;
  const l = (32 + 2 * (b % 4) + 2 * Math.floor(c / 4) - h - c % 4) % 7, m = Math.floor((a + 11 * h + 22 * l) / 451), e = h + l - 7 * m + 114;
  const newYear = day(1, 1), set = new Set([nth(1, 1, 3), nth(2, 1, 3), shiftDate(day(Math.floor(e / 31), e % 31 + 1), -2), shiftDate(nth(6, 1, 1), -7),
    observed(day(6, 19)), observed(day(7, 4)), nth(9, 1, 1), nth(11, 4, 4), observed(day(12, 25))]);
  if (weekday(newYear) !== 6) set.add(observed(newYear)); // A Saturday New Year's Day is not made up on the Friday.
  closures.set(year, set); return set;
}
export const isHoliday = date => holidaysIn(Number(date.slice(0, 4))).has(date);
export const regularHours = now => { const { date, minute } = eastern(now); return !isWeekend(date) && minute >= 570 && minute < 960; };
// Yahoo's closing bar is treated as complete from 17:00 ET.
export function completedThrough(now) {
  const { date, minute } = eastern(now);
  let day = minute >= 1020 ? date : shiftDate(date, -1);
  while (isWeekend(day)) day = shiftDate(day, -1);
  return day;
}
