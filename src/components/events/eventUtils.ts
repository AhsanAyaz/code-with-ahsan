import { formatInTimeZone } from "date-fns-tz";
import { isValidIanaTimezone } from "@/lib/events/timezone";
import type { EventContent } from "@/types/content";

export type DisplayStatus = "upcoming" | "happening today" | "completed" | "cancelled";

export interface StatusDisplay {
  label: string;
  badgeClass: string;
}

function getDayKey(date: Date, timezone?: string | null): string {
  if (timezone && isValidIanaTimezone(timezone)) {
    try {
      return formatInTimeZone(date, timezone, "yyyy-MM-dd");
    } catch {
      // Fall back to UTC YYYY-MM-DD below
    }
  }
  return date.toISOString().slice(0, 10);
}

export function getEventDisplayStatus(event: EventContent, now: Date = new Date()): DisplayStatus {
  if (event.status === "cancelled") return "cancelled";

  if (event.status === "completed" && (event.source === "firestore" || !!event.startAt)) {
    return "completed";
  }

  if (event.startAt) {
    const startDate = new Date(event.startAt);
    if (!Number.isNaN(startDate.getTime())) {
      const rawEnd = event.endAt ?? event.endDate ?? null;
      const parsedEnd = rawEnd ? new Date(rawEnd) : null;
      const endDate = parsedEnd && !Number.isNaN(parsedEnd.getTime()) ? parsedEnd : startDate;

      const nowMs = now.getTime();
      const startMs = startDate.getTime();
      const endMs = endDate.getTime();

      if (nowMs > endMs) return "completed";
      if (nowMs >= startMs && nowMs <= endMs) return "happening today";

      const todayKey = getDayKey(now, event.timezone);
      const startDayKey = getDayKey(startDate, event.timezone);
      if (todayKey === startDayKey) return "happening today";
      if (todayKey > startDayKey) return "completed";
      return "upcoming";
    }
  }

  const today = now.toISOString().slice(0, 10); // YYYY-MM-DD
  const start = event.date.slice(0, 10);
  const end = event.endDate ? event.endDate.slice(0, 10) : start;

  if (today >= start && today <= end) return "happening today";
  if (today > end) return "completed";
  return "upcoming";
}

export function getStatusDisplay(status: DisplayStatus): StatusDisplay {
  switch (status) {
    case "upcoming":
      return { label: "Upcoming", badgeClass: "badge-primary" };
    case "happening today":
      return { label: "Happening Today", badgeClass: "badge-success" };
    case "completed":
      return { label: "Completed", badgeClass: "badge-ghost" };
    case "cancelled":
      return { label: "Cancelled", badgeClass: "badge-error" };
  }
}

export function isSafePublicUrl(
  url: string | null | undefined,
  allowRelative = false
): url is string {
  if (!url) return false;
  const trimmed = url.trim();
  if (!trimmed) return false;
  if (
    allowRelative &&
    trimmed.startsWith("/") &&
    !trimmed.startsWith("//") &&
    !trimmed.startsWith("/\\")
  ) {
    return true;
  }
  try {
    const parsed = new URL(trimmed);
    return parsed.protocol === "http:" || parsed.protocol === "https:";
  } catch {
    return false;
  }
}
