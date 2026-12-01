// Dates in forms are campus (Asia/Almaty, UTC+5) wall-clock strings: "2026-12-04" and "2026-12-04T11:00".
export const pad = (n: number) => String(n).padStart(2, "0");
const utc = (date: string) => new Date(date + "T00:00:00Z");
const iso = (date: Date) => date.toISOString().slice(0, 10);

/** Campus time now, as "YYYY-MM-DDTHH:MM". */
export const campusTime = (now = Date.now()) =>
  new Date(now + 5 * 3600000).toISOString().slice(0, 16);
export const toCampusIso = (value: string) => (value ? value + ":00+05:00" : null);

export const addDays = (date: string, days: number) => {
  const d = utc(date);
  d.setUTCDate(d.getUTCDate() + days);
  return iso(d);
};
/** Same day in another month, or its last day when that month is shorter. */
export const addMonths = (date: string, months: number) => {
  const d = utc(date);
  const day = d.getUTCDate();
  d.setUTCDate(1);
  d.setUTCMonth(d.getUTCMonth() + months);
  const last = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0)).getUTCDate();
  d.setUTCDate(Math.min(day, last));
  return iso(d);
};
/** 0 is Monday. */
export const weekdayOf = (date: string) => (utc(date).getUTCDay() + 6) % 7;
/** Six Monday-first weeks covering the month of `date`. */
export const monthGrid = (date: string) => {
  const first = date.slice(0, 8) + "01";
  const start = addDays(first, -weekdayOf(first));
  return Array.from({ length: 6 }, (_, w) =>
    Array.from({ length: 7 }, (_, d) => addDays(start, w * 7 + d)),
  );
};
export const formatDate = (date: string, options: Intl.DateTimeFormatOptions) =>
  utc(date).toLocaleDateString("en-GB", { timeZone: "UTC", ...options });
export const formatDateTime = (value: string) =>
  `${formatDate(value.slice(0, 10), { weekday: "short", day: "numeric", month: "short", year: "numeric" })}, ${value.slice(11)}`;

/** "9", "9:5", "930", "09.30" -> "09:30"-style time; empty when it is not a time. */
export function parseTime(text: string) {
  const t = text.trim().replace(/[.,\s]/g, ":");
  const m = /^(\d{1,2})(?::(\d{1,2}))?$/.exec(t) || /^(\d{1,2})(\d{2})$/.exec(t);
  if (!m) return "";
  const [h, min] = [Number(m[1]), Number(m[2] ?? 0)];
  return h < 24 && min < 60 ? `${pad(h)}:${pad(min)}` : "";
}
export const times = (step: number, from = 0, to = 24 * 60 - 1) =>
  Array.from({ length: Math.floor((to - from) / step) + 1 }, (_, i) => {
    const t = from + i * step;
    return `${pad(Math.floor(t / 60))}:${pad(t % 60)}`;
  });
