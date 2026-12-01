"use client";

import { useEffect, useState, type FormEvent } from "react";
import { getApp, getApps } from "firebase/app";
import { getAuth, onAuthStateChanged, type User } from "firebase/auth";
import { isSafePublicUrl } from "./eventUtils";

interface WebinarRegistrationCardProps {
  slug: string;
  eventTitle: string;
  spotsRemaining?: number | null;
}

interface RegistrationSuccessState {
  alreadyRegistered: boolean;
  googleCalendarUrl: string;
  icsUrl: string;
}

export default function WebinarRegistrationCard({
  slug,
  eventTitle,
  spotsRemaining,
}: WebinarRegistrationCardProps) {
  const [currentUser, setCurrentUser] = useState<User | null>(null);
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [speakerQuestion, setSpeakerQuestion] = useState("");
  const [website, setWebsite] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [confirmation, setConfirmation] = useState<RegistrationSuccessState | null>(null);

  useEffect(() => {
    if (getApps().length === 0) return;

    try {
      const auth = getAuth(getApp());
      const unsub = onAuthStateChanged(auth, (user) => {
        setCurrentUser(user);
        if (user) {
          if (user.displayName) {
            setName((prev) => prev || user.displayName || "");
          }
          if (user.email) {
            setEmail((prev) => prev || user.email || "");
          }
        }
      });
      return () => unsub();
    } catch {
      // Ignore if Firebase client SDK is not initialized
    }
  }, []);

  const handleSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setError(null);
    setSubmitting(true);

    try {
      const headers: Record<string, string> = {
        "Content-Type": "application/json",
      };

      if (currentUser) {
        try {
          const idToken = await currentUser.getIdToken();
          if (idToken) {
            headers.Authorization = `Bearer ${idToken}`;
          }
        } catch {
          // Proceed without Bearer token if token refresh fails
        }
      }

      const trimmedQuestion = speakerQuestion.trim();
      const response = await fetch(`/api/events/${encodeURIComponent(slug)}/register`, {
        method: "POST",
        headers,
        body: JSON.stringify({
          name: name.trim(),
          email: email.trim(),
          answers: trimmedQuestion ? { speakerQuestion: trimmedQuestion } : undefined,
          website,
        }),
      });

      const payload = (await response.json().catch(() => ({}))) as {
        ok?: boolean;
        alreadyRegistered?: boolean;
        googleCalendarUrl?: string;
        icsUrl?: string;
        error?: string;
      };

      if (!response.ok || !payload.ok) {
        setError(payload.error || "Could not complete registration. Please try again.");
        return;
      }

      setConfirmation({
        alreadyRegistered: Boolean(payload.alreadyRegistered),
        googleCalendarUrl: payload.googleCalendarUrl ?? "",
        icsUrl: payload.icsUrl ?? `/api/events/${encodeURIComponent(slug)}/ics`,
      });
    } catch {
      setError("Network error while registering. Please check your connection and try again.");
    } finally {
      setSubmitting(false);
    }
  };

  if (confirmation) {
    const safeGcalUrl = isSafePublicUrl(confirmation.googleCalendarUrl)
      ? confirmation.googleCalendarUrl
      : null;
    const safeIcsUrl = isSafePublicUrl(confirmation.icsUrl, true) ? confirmation.icsUrl : null;

    return (
      <div className="card bg-base-200 border border-success/40">
        <div className="card-body space-y-4">
          <div className="alert alert-success">
            <div>
              <h2 className="font-bold text-base">
                {confirmation.alreadyRegistered
                  ? "You're already registered!"
                  : "You're registered!"}
              </h2>
              <p className="text-sm">
                Check your inbox for your confirmation email and personal Google Meet join link for{" "}
                <span className="font-medium">{eventTitle}</span>.
              </p>
            </div>
          </div>

          <div className="flex flex-wrap gap-3">
            {safeGcalUrl ? (
              <a
                href={safeGcalUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="btn btn-primary btn-sm"
              >
                Add to Google Calendar
              </a>
            ) : null}
            {safeIcsUrl ? (
              <a href={safeIcsUrl} download={`${slug}.ics`} className="btn btn-outline btn-sm">
                Download .ics
              </a>
            ) : null}
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="card bg-base-200 border border-base-300">
      <div className="card-body">
        <div className="flex flex-wrap items-center justify-between gap-2 mb-1">
          <h2 className="card-title text-base-content">Reserve your spot</h2>
          {typeof spotsRemaining === "number" && spotsRemaining > 0 ? (
            <span className="badge badge-info badge-outline">
              {spotsRemaining} {spotsRemaining === 1 ? "spot" : "spots"} left
            </span>
          ) : null}
        </div>
        <p className="text-sm text-base-content/70 mb-4">
          Register below to receive your calendar invite and personal Google Meet join link by email.
        </p>

        {error ? (
          <div role="alert" className="alert alert-error mb-4 text-sm">
            <span>{error}</span>
          </div>
        ) : null}

        <form onSubmit={handleSubmit} className="space-y-4">
          {/* Honeypot field: visually hidden from real users */}
          <div className="hidden" aria-hidden="true">
            <label htmlFor={`website-${slug}`}>Website</label>
            <input
              id={`website-${slug}`}
              type="text"
              name="website"
              tabIndex={-1}
              autoComplete="off"
              value={website}
              onChange={(e) => setWebsite(e.target.value)}
            />
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <label className="form-control w-full">
              <span className="label-text text-sm font-medium mb-1">Full Name *</span>
              <input
                type="text"
                name="name"
                required
                maxLength={120}
                placeholder="Your full name"
                className="input input-bordered w-full"
                value={name}
                onChange={(e) => setName(e.target.value)}
                disabled={submitting}
              />
            </label>

            <label className="form-control w-full">
              <span className="label-text text-sm font-medium mb-1">Email Address *</span>
              <input
                type="email"
                name="email"
                required
                maxLength={320}
                placeholder="you@example.com"
                className="input input-bordered w-full"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                disabled={submitting}
              />
            </label>
          </div>

          <label className="form-control w-full">
            <span className="label-text text-sm font-medium mb-1">
              Question or topic you&apos;d like covered (optional)
            </span>
            <textarea
              name="speakerQuestion"
              maxLength={500}
              rows={3}
              placeholder="Share a question for the speaker..."
              className="textarea textarea-bordered w-full"
              value={speakerQuestion}
              onChange={(e) => setSpeakerQuestion(e.target.value)}
              disabled={submitting}
            />
          </label>

          <div className="pt-1">
            <button type="submit" className="btn btn-primary" disabled={submitting}>
              {submitting ? (
                <>
                  <span className="loading loading-spinner loading-sm" />
                  Registering...
                </>
              ) : (
                "Register for Webinar"
              )}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
