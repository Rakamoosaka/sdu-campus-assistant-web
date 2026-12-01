import { useQuery } from "@tanstack/react-query";
import { CalendarDays, Newspaper, Wrench } from "lucide-react";
import { asUtc, get, type News, type NewsKind } from "./api";

export const NEWS_KINDS: Record<
  NewsKind,
  { label: string; plural: string; hint: string; icon: typeof Newspaper }
> = {
  news: { label: "News", plural: "News", hint: "Something to know", icon: Newspaper },
  event: { label: "Event", plural: "Events", hint: "Has a date and time", icon: CalendarDays },
  service: {
    label: "Service change",
    plural: "Service changes",
    hint: "Closed, moved or broken",
    icon: Wrench,
  },
};
export const KIND_ORDER = Object.keys(NEWS_KINDS) as NewsKind[];

export const useNews = (enabled = true) =>
  useQuery({
    queryKey: ["news"],
    queryFn: () => get<News[]>("/announcements"),
    enabled,
    refetchInterval: 60000,
  });

const part = (date: Date, options: Intl.DateTimeFormatOptions) =>
  date.toLocaleString("en-GB", { timeZone: "Asia/Almaty", ...options });
const day = (date: Date) =>
  part(date, { weekday: "short", day: "numeric", month: "short" });
const time = (date: Date) =>
  part(date, { hour: "2-digit", minute: "2-digit" });

export function eventTime(starts: string, ends: string | null) {
  const from = asUtc(starts);
  if (!ends) return `${day(from)}, ${time(from)}`;
  const to = asUtc(ends);
  return day(from) === day(to)
    ? `${day(from)}, ${time(from)}–${time(to)}`
    : `${day(from)}, ${time(from)} – ${day(to)}, ${time(to)}`;
}

/** "Happening now", "Today" or "Tomorrow" where that helps; otherwise nothing. */
export function eventSoon(starts: string, ends: string | null, now = new Date()) {
  const from = asUtc(starts);
  if (from <= now && ends && now < asUtc(ends)) return "Happening now";
  if (day(from) === day(now)) return from > now ? "Today" : "Started";
  if (from > now && day(from) === day(new Date(now.getTime() + 86400000)))
    return "Tomorrow";
  return "";
}

export const latestShown = (rows: News[]) =>
  rows.reduce((latest, n) => (asUtc(n.shown_at) > asUtc(latest) ? n.shown_at : latest), rows[0].shown_at);
