"use client";

import { useState } from "react";

export interface WebinarRegistrationCardProps {
  slug: string;
  eventTitle: string;
  spotsRemaining?: number | null;
  buttonText?: string;
}

export default function WebinarRegistrationCard({
  slug,
  eventTitle,
  spotsRemaining,
  buttonText = "Register",
}: WebinarRegistrationCardProps) {
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [website, setWebsite] = useState(""); // honeypot
  const [speakerQuestion, setSpeakerQuestion] = useState("");
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [successData, setSuccessData] = useState<{
    alreadyRegistered: boolean;
    icsUrl?: string;
    googleCalendarUrl?: string;
  } | null>(null);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setIsSubmitting(true);
    setError(null);

    try {
      const res = await fetch(`/api/events/${encodeURIComponent(slug)}/register`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          name: name.trim(),
          email: email.trim(),
          website,
          answers: speakerQuestion.trim()
            ? { speakerQuestion: speakerQuestion.trim() }
            : {},
        }),
      });

      if (!res.ok) {
        if (res.status === 409) {
          throw new Error("Registration is full for this event.");
        }
        if (res.status === 429) {
          throw new Error("Too many registration attempts. Please try again later.");
        }
        throw new Error("Failed to register. Please try again.");
      }

      const data = await res.json();
      setSuccessData({
        alreadyRegistered: Boolean(data.alreadyRegistered),
        icsUrl: data.icsUrl,
        googleCalendarUrl: data.googleCalendarUrl,
      });
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : "An unexpected error occurred.");
    } finally {
      setIsSubmitting(false);
    }
  }

  if (successData) {
    return (
      <div className="card bg-base-200 border border-base-300">
        <div className="card-body">
          <h2 className="card-title text-base-content text-xl">
            {successData.alreadyRegistered
              ? "You're already registered!"
              : "You're registered!"}
          </h2>
          <p className="text-sm text-base-content/70">
            {successData.alreadyRegistered
              ? `We have resent your confirmation email for ${eventTitle}.`
              : `We've saved your spot for ${eventTitle}. Check your email for details.`}
          </p>

          <div className="flex flex-wrap gap-3 mt-4">
            {successData.googleCalendarUrl ? (
              <a
                href={successData.googleCalendarUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="btn btn-primary btn-sm"
              >
                Add to Google Calendar
              </a>
            ) : null}
            {successData.icsUrl ? (
              <a
                href={successData.icsUrl}
                download={`${slug}.ics`}
                className="btn btn-outline btn-sm"
              >
                Download (.ics)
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
        <div className="flex items-center justify-between gap-2 mb-2">
          <h2 className="card-title text-base-content text-xl">Reserve your spot</h2>
          {typeof spotsRemaining === "number" && spotsRemaining > 0 ? (
            <span className="badge badge-info badge-outline">
              {spotsRemaining} {spotsRemaining === 1 ? "spot" : "spots"} remaining
            </span>
          ) : null}
        </div>

        {error ? (
          <div role="alert" className="alert alert-error text-sm mb-4">
            <span>{error}</span>
          </div>
        ) : null}

        <form onSubmit={handleSubmit} className="space-y-4">
          {/* Honeypot field for bot protection */}
          <div className="hidden" aria-hidden="true">
            <label htmlFor="website">Website</label>
            <input
              id="website"
              name="website"
              type="text"
              tabIndex={-1}
              autoComplete="off"
              value={website}
              onChange={(e) => setWebsite(e.target.value)}
            />
          </div>

          <div className="form-control">
            <label className="label" htmlFor="register-name">
              <span className="label-text font-medium text-base-content">Full Name</span>
            </label>
            <input
              id="register-name"
              type="text"
              required
              placeholder="e.g. Jane Doe"
              className="input input-bordered w-full bg-base-100"
              value={name}
              onChange={(e) => setName(e.target.value)}
              disabled={isSubmitting}
            />
          </div>

          <div className="form-control">
            <label className="label" htmlFor="register-email">
              <span className="label-text font-medium text-base-content">Email Address</span>
            </label>
            <input
              id="register-email"
              type="email"
              required
              placeholder="e.g. jane@example.com"
              className="input input-bordered w-full bg-base-100"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              disabled={isSubmitting}
            />
          </div>

          <div className="form-control">
            <label className="label" htmlFor="register-question">
              <span className="label-text font-medium text-base-content">
                Questions for the speaker (optional)
              </span>
            </label>
            <textarea
              id="register-question"
              rows={2}
              placeholder="Anything specific you'd like to learn or ask?"
              className="textarea textarea-bordered w-full bg-base-100"
              value={speakerQuestion}
              onChange={(e) => setSpeakerQuestion(e.target.value)}
              disabled={isSubmitting}
            />
          </div>

          <button
            type="submit"
            disabled={isSubmitting}
            className="btn btn-primary w-full mt-2"
          >
            {isSubmitting ? "Registering..." : buttonText}
          </button>
        </form>
      </div>
    </div>
  );
}
