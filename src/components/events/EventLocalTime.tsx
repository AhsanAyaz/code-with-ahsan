"use client";

import { useSyncExternalStore } from "react";
import { formatInTimeZone } from "date-fns-tz";
import { isValidIanaTimezone } from "@/types/communityEvents";

interface EventLocalTimeProps {
  startAt: string;
  endAt?: string | null;
  timezone?: string | null;
  compact?: boolean;
}

const emptySubscribe = () => () => {};

function getClientTimezone(): string | null {
  try {
    const detected = Intl.DateTimeFormat().resolvedOptions().timeZone;
    return detected && isValidIanaTimezone(detected) ? detected : null;
  } catch {
    return null;
  }
}

function getServerTimezone(): string | null {
  return null;
}

function formatDateRangeInZone(
  start: Date,
  end: Date | null,
  timezone: string,
  compact: boolean
): string {
  const datePattern = compact ? "MMM d, yyyy" : "EEEE, MMMM d, yyyy";
  const tzAbbr = formatInTimeZone(start, timezone, "zzz");

  if (end && end.getTime() > start.getTime()) {
    const startDay = formatInTimeZone(start, timezone, "yyyy-MM-dd");
    const endDay = formatInTimeZone(end, timezone, "yyyy-MM-dd");

    if (startDay === endDay) {
      return `${formatInTimeZone(start, timezone, datePattern)} · ${formatInTimeZone(
        start,
        timezone,
        "h:mm a"
      )} – ${formatInTimeZone(end, timezone, "h:mm a")} ${tzAbbr}`;
    }

    return `${formatInTimeZone(start, timezone, `${datePattern}, h:mm a`)} – ${formatInTimeZone(
      end,
      timezone,
      `${datePattern}, h:mm a`
    )} ${tzAbbr}`;
  }

  return `${formatInTimeZone(start, timezone, `${datePattern} · h:mm a`)} ${tzAbbr}`;
}

export default function EventLocalTime({
  startAt,
  endAt,
  timezone,
  compact = false,
}: EventLocalTimeProps) {
  const viewerTimezone = useSyncExternalStore(emptySubscribe, getClientTimezone, getServerTimezone);

  const startDate = new Date(startAt);
  if (Number.isNaN(startDate.getTime())) {
    return <span className="text-sm text-base-content/60">{startAt}</span>;
  }

  const parsedEnd = endAt ? new Date(endAt) : null;
  const endDate = parsedEnd && !Number.isNaN(parsedEnd.getTime()) ? parsedEnd : null;
  const eventTimezone = timezone && isValidIanaTimezone(timezone) ? timezone : "UTC";
  const showDifferentViewerTz = Boolean(viewerTimezone && viewerTimezone !== eventTimezone);

  if (compact) {
    return (
      <div className="text-sm text-base-content/60 space-y-0.5">
        <p>
          <time dateTime={startDate.toISOString()}>
            {showDifferentViewerTz && viewerTimezone
              ? formatDateRangeInZone(startDate, endDate, viewerTimezone, true)
              : formatDateRangeInZone(startDate, endDate, eventTimezone, true)}
          </time>
        </p>
        {showDifferentViewerTz ? (
          <p className="text-xs text-base-content/50">
            Event time: {formatDateRangeInZone(startDate, endDate, eventTimezone, true)} (
            {eventTimezone})
          </p>
        ) : null}
      </div>
    );
  }

  return (
    <div className="text-sm text-base-content/70 space-y-1">
      {showDifferentViewerTz && viewerTimezone ? (
        <>
          <p>
            <time dateTime={startDate.toISOString()}>
              🕒 {formatDateRangeInZone(startDate, endDate, viewerTimezone, false)}
            </time>{" "}
            <span className="text-base-content/60">(Your timezone: {viewerTimezone})</span>
          </p>
          <p className="text-xs text-base-content/60">
            Event timezone ({eventTimezone}):{" "}
            {formatDateRangeInZone(startDate, endDate, eventTimezone, false)}
          </p>
        </>
      ) : (
        <p>
          <time dateTime={startDate.toISOString()}>
            🕒 {formatDateRangeInZone(startDate, endDate, eventTimezone, false)}
          </time>{" "}
          <span className="text-base-content/60">
            ({eventTimezone}
            {viewerTimezone === eventTimezone ? " — your local timezone" : ""})
          </span>
        </p>
      )}
    </div>
  );
}
