"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import EventLocalTime from "@/components/events/EventLocalTime";
import { isSafePublicUrl } from "@/components/events/eventUtils";

interface JoinClientProps {
  mode: "waiting-room" | "active";
  slug: string;
  token: string;
  eventTitle: string;
  startAt: string;
  endAt: string;
  timezone: string;
  opensAt?: string;
}

interface JoinApiResponse {
  ok?: boolean;
  meetLink?: string;
  error?: string;
  code?: string;
}

function formatCountdown(remainingMs: number): string {
  const totalSeconds = Math.max(0, Math.floor(remainingMs / 1000));
  const days = Math.floor(totalSeconds / 86400);
  const hours = Math.floor((totalSeconds % 86400) / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  const seconds = totalSeconds % 60;

  const pad = (n: number) => String(n).padStart(2, "0");
  if (days > 0) {
    return `${days}d ${pad(hours)}h ${pad(minutes)}m ${pad(seconds)}s`;
  }
  return `${pad(hours)}h ${pad(minutes)}m ${pad(seconds)}s`;
}

async function requestJoinMeetLink(
  slug: string,
  token: string
): Promise<{ ok: true; meetLink: string } | { ok: false; error: string }> {
  try {
    const res = await fetch(`/api/events/${encodeURIComponent(slug)}/join`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ token }),
    });
    const data = (await res.json().catch(() => ({}))) as JoinApiResponse;
    if (!res.ok || !data.ok || !data.meetLink || !isSafePublicUrl(data.meetLink)) {
      return { ok: false, error: data.error || "Unable to open the meeting link right now." };
    }
    return { ok: true, meetLink: data.meetLink };
  } catch {
    return { ok: false, error: "Network error while connecting to the webinar. Please try again." };
  }
}

export default function JoinClient({
  mode,
  slug,
  token,
  eventTitle,
  startAt,
  endAt,
  timezone,
  opensAt,
}: JoinClientProps) {
  const [status, setStatus] = useState<"waiting" | "joining" | "ready" | "error">(
    mode === "waiting-room" ? "waiting" : "joining"
  );
  const [meetLink, setMeetLink] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [remainingMs, setRemainingMs] = useState<number | null>(null);

  const autoJoinAttemptedRef = useRef(false);
  const isMountedRef = useRef(true);

  useEffect(() => {
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
    };
  }, []);

  const applyJoinOutcome = useCallback(
    (outcome: Awaited<ReturnType<typeof requestJoinMeetLink>>) => {
      if (!isMountedRef.current) return;
      if (!outcome.ok) {
        setStatus("error");
        setError(outcome.error);
        return;
      }
      setMeetLink(outcome.meetLink);
      setStatus("ready");
      window.location.replace(outcome.meetLink);
    },
    []
  );

  const handleManualJoin = async () => {
    setError(null);
    setStatus("joining");
    applyJoinOutcome(await requestJoinMeetLink(slug, token));
  };

  useEffect(() => {
    if (mode !== "active" || autoJoinAttemptedRef.current) return;
    autoJoinAttemptedRef.current = true;
    void requestJoinMeetLink(slug, token).then(applyJoinOutcome);
  }, [mode, slug, token, applyJoinOutcome]);

  useEffect(() => {
    if (mode !== "waiting-room" || !opensAt) return;
    const opensAtMs = new Date(opensAt).getTime();
    if (Number.isNaN(opensAtMs)) return;

    const tick = () => {
      setRemainingMs(Math.max(0, opensAtMs - Date.now()));
    };

    const initialTimer = setTimeout(tick, 0);
    const interval = setInterval(tick, 1000);

    return () => {
      clearTimeout(initialTimer);
      clearInterval(interval);
    };
  }, [mode, opensAt]);

  const eventUrl = `/events/${encodeURIComponent(slug)}`;

  if (status === "waiting") {
    const windowOpened = remainingMs !== null && remainingMs <= 0;
    return (
      <div className="card bg-base-200 border border-base-300">
        <div className="card-body space-y-4">
          <span className="badge badge-info w-fit">Waiting Room</span>
          <h1 className="text-2xl font-bold text-base-content">{eventTitle}</h1>
          <p className="text-sm text-base-content/80">
            This join link opens 30 minutes before the webinar starts.
          </p>

          <div className="bg-base-100 rounded-lg border border-base-300 p-4">
            <EventLocalTime startAt={startAt} endAt={endAt} timezone={timezone} />
          </div>

          {windowOpened ? (
            <div className="pt-2">
              <button
                type="button"
                className="btn btn-primary"
                onClick={() => void handleManualJoin()}
              >
                Join Google Meet
              </button>
            </div>
          ) : remainingMs !== null ? (
            <div className="bg-primary/10 border border-primary/20 rounded-lg p-4 text-center">
              <p className="text-xs uppercase tracking-wide text-base-content/60 mb-1">
                Join room opens in
              </p>
              <p className="text-2xl font-mono font-bold text-primary">
                {formatCountdown(remainingMs)}
              </p>
            </div>
          ) : null}

          <div>
            <Link href={eventUrl} className="btn btn-outline btn-sm">
              View Event Details
            </Link>
          </div>
        </div>
      </div>
    );
  }

  if (status === "error") {
    return (
      <div className="card bg-base-200 border border-base-300">
        <div className="card-body space-y-4">
          <h1 className="text-xl font-bold text-base-content">{eventTitle}</h1>
          <div role="alert" className="alert alert-error">
            <span>{error}</span>
          </div>
          <div className="flex flex-wrap gap-3">
            <button
              type="button"
              className="btn btn-primary btn-sm"
              onClick={() => void handleManualJoin()}
            >
              Try Again
            </button>
            <Link href={eventUrl} className="btn btn-outline btn-sm">
              View Event Page
            </Link>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="card bg-base-200 border border-base-300">
      <div className="card-body items-center text-center py-10 space-y-4">
        <span className="loading loading-spinner loading-lg text-primary" />
        <h1 className="text-2xl font-bold text-base-content">Joining Google Meet...</h1>
        <p className="text-sm text-base-content/70">{eventTitle}</p>
        {meetLink ? (
          <div className="pt-2 space-y-2">
            <p className="text-xs text-base-content/60">
              If you aren&apos;t redirected automatically, use the button below:
            </p>
            <a href={meetLink} className="btn btn-primary">
              Open Google Meet
            </a>
          </div>
        ) : null}
      </div>
    </div>
  );
}
