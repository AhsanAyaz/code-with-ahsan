"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import EventLocalTime from "@/components/events/EventLocalTime";
import { isSafePublicUrl } from "@/components/events/eventUtils";
import type { RsvpStatus } from "@/types/communityEvents";

interface RsvpClientProps {
  slug: string;
  token: string;
  initialChoice: "confirmed" | "declined";
  eventTitle: string;
}

interface RsvpResponseData {
  ok?: boolean;
  rsvpStatus?: RsvpStatus;
  eventTitle?: string;
  startAt?: string;
  timezone?: string;
  googleCalendarUrl?: string;
  error?: string;
}

async function submitRsvpRequest(
  slug: string,
  token: string,
  choice: "confirmed" | "declined"
): Promise<{ ok: true; data: RsvpResponseData } | { ok: false; error: string }> {
  try {
    const res = await fetch(`/api/events/${encodeURIComponent(slug)}/rsvp`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ token, choice }),
    });
    const data = (await res.json().catch(() => ({}))) as RsvpResponseData;
    if (!res.ok || !data.ok) {
      return { ok: false, error: data.error || "Unable to update your RSVP. Please try again." };
    }
    return { ok: true, data };
  } catch {
    return { ok: false, error: "Network error while updating your RSVP. Please try again." };
  }
}

export default function RsvpClient({
  slug,
  token,
  initialChoice,
  eventTitle,
}: RsvpClientProps) {
  const [loading, setLoading] = useState(true);
  const [updating, setUpdating] = useState(false);
  const [rsvpStatus, setRsvpStatus] = useState<"confirmed" | "declined">(initialChoice);
  const [resolvedTitle, setResolvedTitle] = useState(eventTitle);
  const [startAt, setStartAt] = useState<string | null>(null);
  const [timezone, setTimezone] = useState<string | null>(null);
  const [googleCalendarUrl, setGoogleCalendarUrl] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const applyRsvpData = (data: RsvpResponseData) => {
    if (data.rsvpStatus === "confirmed" || data.rsvpStatus === "declined") {
      setRsvpStatus(data.rsvpStatus);
    }
    if (data.eventTitle) setResolvedTitle(data.eventTitle);
    if (data.startAt) setStartAt(data.startAt);
    if (data.timezone) setTimezone(data.timezone);
    if (data.googleCalendarUrl && isSafePublicUrl(data.googleCalendarUrl)) {
      setGoogleCalendarUrl(data.googleCalendarUrl);
    }
  };

  useEffect(() => {
    let cancelled = false;

    async function syncInitialRsvp() {
      const outcome = await submitRsvpRequest(slug, token, initialChoice);
      if (cancelled) return;
      if (outcome.ok) {
        applyRsvpData(outcome.data);
      } else {
        setError(outcome.error);
      }
      setLoading(false);
    }

    void syncInitialRsvp();

    return () => {
      cancelled = true;
    };
  }, [slug, token, initialChoice]);

  const handleToggleChoice = async (nextChoice: "confirmed" | "declined") => {
    setError(null);
    setUpdating(true);
    const outcome = await submitRsvpRequest(slug, token, nextChoice);
    if (outcome.ok) {
      applyRsvpData(outcome.data);
    } else {
      setError(outcome.error);
    }
    setUpdating(false);
  };

  if (loading) {
    return (
      <div className="card bg-base-200 border border-base-300">
        <div className="card-body items-center text-center py-10 space-y-3">
          <span className="loading loading-spinner loading-lg text-primary" />
          <h1 className="text-xl font-bold text-base-content">Updating your RSVP...</h1>
          <p className="text-sm text-base-content/70">{resolvedTitle}</p>
        </div>
      </div>
    );
  }

  if (error && !startAt) {
    return (
      <div className="card bg-base-200 border border-base-300">
        <div className="card-body space-y-4">
          <div role="alert" className="alert alert-error">
            <span>{error}</span>
          </div>
          <div>
            <Link href={`/events/${encodeURIComponent(slug)}`} className="btn btn-primary btn-sm">
              Back to Event Page
            </Link>
          </div>
        </div>
      </div>
    );
  }

  const isConfirmed = rsvpStatus === "confirmed";

  return (
    <div className="card bg-base-200 border border-base-300">
      <div className="card-body space-y-4">
        <div className={`alert ${isConfirmed ? "alert-success" : "alert-info"}`}>
          <div>
            <h1 className="text-lg font-bold">
              {isConfirmed
                ? "You're confirmed! See you there."
                : "Thanks for letting us know—we've freed up your spot."}
            </h1>
            <p className="text-sm mt-1">{resolvedTitle}</p>
          </div>
        </div>

        {error ? (
          <div role="alert" className="alert alert-error text-sm">
            <span>{error}</span>
          </div>
        ) : null}

        {startAt ? (
          <div className="bg-base-100 rounded-lg border border-base-300 p-4">
            <EventLocalTime startAt={startAt} timezone={timezone} />
          </div>
        ) : null}

        <div className="flex flex-wrap items-center gap-3 pt-2">
          {isConfirmed && googleCalendarUrl ? (
            <a
              href={googleCalendarUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="btn btn-primary btn-sm"
            >
              Add to Google Calendar
            </a>
          ) : null}

          <Link href={`/events/${encodeURIComponent(slug)}`} className="btn btn-outline btn-sm">
            View Event Page
          </Link>

          <button
            type="button"
            disabled={updating}
            onClick={() => void handleToggleChoice(isConfirmed ? "declined" : "confirmed")}
            className="btn btn-ghost btn-sm"
          >
            {updating ? (
              <span className="loading loading-spinner loading-xs" />
            ) : isConfirmed ? (
              "Actually, I can't make it"
            ) : (
              "Changed your mind? Confirm attendance"
            )}
          </button>
        </div>
      </div>
    </div>
  );
}
