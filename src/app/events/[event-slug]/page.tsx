import { cache } from "react";
import { notFound, redirect } from "next/navigation";
import { getEventBySlug } from "@/lib/content/contentProvider";
import LegitMarkdown from "@/components/LegitMarkdown";
import EventLocalTime from "@/components/events/EventLocalTime";
import WebinarRegistrationCard from "@/components/events/WebinarRegistrationCard";
import {
  getEventDisplayStatus,
  getStatusDisplay,
  isSafePublicUrl,
} from "@/components/events/eventUtils";

const BASE_URL = process.env.NEXT_PUBLIC_SITE_URL ?? "https://www.codewithahsan.dev";

// Render on demand so newly published Firestore webinars never hit a cached
// ISR 404 or prerender fallback mismatch, and spots/recap updates show immediately.
export const dynamic = "force-dynamic";

interface PageProps {
  params: Promise<{ "event-slug": string }>;
}

const getCachedEventBySlug = cache((slug: string) => getEventBySlug(slug));

export async function generateMetadata({ params }: PageProps) {
  const { "event-slug": slug } = await params;
  const event = await getCachedEventBySlug(slug);
  if (!event) {
    return {
      title: "Event Not Found",
      alternates: {
        canonical: `${BASE_URL}/events`,
      },
    };
  }
  return {
    title: `${event.title} | CodeWithAhsan`,
    description: event.description,
    alternates: {
      canonical: `${BASE_URL}/events/${slug}`,
    },
    openGraph: {
      title: event.title,
      description: event.description,
      images: isSafePublicUrl(event.bannerImage, true) ? [event.bannerImage] : [],
    },
  };
}

export default async function EventDetailPage({ params }: PageProps) {
  const { "event-slug": slug } = await params;
  const event = await getCachedEventBySlug(slug);

  if (!event) notFound();

  // If a dedicated route is configured, hand off to it.
  if (event.dedicatedRoute) {
    redirect(event.dedicatedRoute);
  }

  const displayStatus = getEventDisplayStatus(event);
  const { label: statusLabel, badgeClass: statusBadge } = getStatusDisplay(displayStatus);
  const isCancelled = displayStatus === "cancelled";
  const isCompleted = displayStatus === "completed";
  const isFirestoreEvent = event.source === "firestore";
  const showSpotsBadge =
    isFirestoreEvent &&
    event.registrationEnabled &&
    !isCancelled &&
    !isCompleted &&
    typeof event.spotsRemaining === "number";

  const safeBannerUrl = isSafePublicUrl(event.bannerImage, true) ? event.bannerImage : null;
  const safeFeedbackUrl = isSafePublicUrl(event.audienceMeterFeedbackUrl)
    ? event.audienceMeterFeedbackUrl
    : null;
  const safeRecordings = (event.recordingUrls ?? []).filter(
    (rec) => rec.isPublic !== false && isSafePublicUrl(rec.url)
  );
  const safeScreenshots = (event.screenshots ?? []).filter((shot) =>
    isSafePublicUrl(shot.url, true)
  );
  const hasRecapSection =
    isCompleted &&
    Boolean(
      safeFeedbackUrl ||
      event.recapSummaryMarkdown?.trim() ||
      safeRecordings.length > 0 ||
      safeScreenshots.length > 0
    );

  const formattedLegacyStart = new Date(event.date).toLocaleDateString("en-US", {
    year: "numeric",
    month: "long",
    day: "numeric",
  });
  const formattedLegacyEnd = event.endDate
    ? new Date(event.endDate).toLocaleDateString("en-US", {
        year: "numeric",
        month: "long",
        day: "numeric",
      })
    : null;

  return (
    <div>
      <section className="bg-base-200 page-padding py-12">
        <div className="max-w-3xl mx-auto">
          {isCancelled ? (
            <div role="alert" className="alert alert-error mb-6">
              <span>This event has been cancelled and registration is closed.</span>
            </div>
          ) : null}

          {safeBannerUrl ? (
            <div className="mb-6 overflow-hidden rounded-xl border border-base-300 bg-base-300">
              {/* Arbitrary portal-supplied banner URLs may come from unconfigured external hosts */}
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img
                src={safeBannerUrl}
                alt={event.title}
                className="w-full max-h-[420px] object-cover"
              />
            </div>
          ) : null}

          <div className="flex flex-wrap gap-2 mb-4">
            <span className="badge badge-secondary capitalize">{event.type.replace("-", " ")}</span>
            <span className={`badge ${statusBadge}`}>{statusLabel}</span>
            {showSpotsBadge ? (
              event.spotsRemaining === 0 ? (
                <span className="badge badge-warning">Registration is full</span>
              ) : (
                <span className="badge badge-info badge-outline">
                  {event.spotsRemaining} {event.spotsRemaining === 1 ? "spot" : "spots"} remaining
                </span>
              )
            ) : null}
          </div>

          <h1 className="text-3xl md:text-4xl font-extrabold mb-3 text-base-content">
            {event.title}
          </h1>
          <p className="text-base-content/70 mb-4">{event.description}</p>

          <div className="space-y-1.5">
            {event.startAt ? (
              <EventLocalTime
                startAt={event.startAt}
                endAt={event.endAt}
                timezone={event.timezone}
              />
            ) : (
              <p className="text-sm text-base-content/60">
                {formattedLegacyStart}
                {formattedLegacyEnd && formattedLegacyEnd !== formattedLegacyStart
                  ? ` - ${formattedLegacyEnd}`
                  : ""}
              </p>
            )}
            {event.location ? (
              <p className="text-sm text-base-content/60">📍 {event.location}</p>
            ) : null}
            {event.speaker ? (
              <p className="text-sm text-base-content/60">🎤 {event.speaker}</p>
            ) : null}
          </div>

          {!isCancelled && !isCompleted && isFirestoreEvent ? (
            <div className="mt-4">
              <a
                href={`/api/events/${encodeURIComponent(event.slug)}/ics`}
                download={`${event.slug}.ics`}
                className="btn btn-outline btn-xs"
              >
                Add to Calendar (.ics)
              </a>
            </div>
          ) : null}
        </div>
      </section>

      {isFirestoreEvent && !isCancelled && !isCompleted && event.registrationEnabled ? (
        <section className="bg-base-100 page-padding pt-10">
          <div className="max-w-3xl mx-auto">
            {event.spotsRemaining === 0 ? (
              <div className="card bg-base-200 border border-base-300">
                <div className="card-body">
                  <h2 className="card-title text-base-content">Registration is full</h2>
                  <p className="text-sm text-base-content/70">
                    All spots for this session have been claimed.
                  </p>
                </div>
              </div>
            ) : (
              <WebinarRegistrationCard
                slug={event.slug}
                eventTitle={event.title}
                spotsRemaining={event.spotsRemaining ?? null}
                buttonText="Register"
              />
            )}
          </div>
        </section>
      ) : null}

      {hasRecapSection ? (
        <section className="bg-base-100 page-padding pt-12">
          <div className="max-w-3xl mx-auto space-y-8">
            {safeFeedbackUrl ? (
              <div className="card bg-primary/10 border border-primary/20">
                <div className="card-body flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
                  <div>
                    <h2 className="card-title text-lg text-base-content">Attended this session?</h2>
                    <p className="text-sm text-base-content/70">
                      Let us know what you thought and help shape future community events.
                    </p>
                  </div>
                  <a
                    href={safeFeedbackUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="btn btn-primary btn-sm shrink-0"
                  >
                    Share Session Feedback
                  </a>
                </div>
              </div>
            ) : null}

            {event.recapSummaryMarkdown?.trim() ? (
              <div>
                <h2 className="text-2xl font-bold mb-4 text-base-content">Post-Event Recap</h2>
                <div className="prose dark:prose-invert prose-base max-w-none">
                  <LegitMarkdown>{event.recapSummaryMarkdown}</LegitMarkdown>
                </div>
              </div>
            ) : null}

            {safeRecordings.length > 0 ? (
              <div>
                <h2 className="text-2xl font-bold mb-4 text-base-content">Watch Recording</h2>
                <div className="flex flex-wrap gap-3">
                  {safeRecordings.map((rec, index) => (
                    <a
                      key={`${rec.url}-${index}`}
                      href={rec.url}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="btn btn-outline btn-sm"
                    >
                      {rec.label}
                    </a>
                  ))}
                </div>
              </div>
            ) : null}

            {safeScreenshots.length > 0 ? (
              <div>
                <h2 className="text-2xl font-bold mb-4 text-base-content">Event Highlights</h2>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  {safeScreenshots.map((shot) => (
                    <figure
                      key={shot.id}
                      className="overflow-hidden rounded-lg border border-base-300 bg-base-200"
                    >
                      <a
                        href={shot.url}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="block bg-base-300 aspect-video overflow-hidden"
                      >
                        {/* eslint-disable-next-line @next/next/no-img-element */}
                        <img
                          src={shot.url}
                          alt={shot.caption || `${event.title} highlight`}
                          className="w-full h-full object-contain"
                          loading="lazy"
                        />
                      </a>
                      {shot.caption ? (
                        <figcaption className="px-3 py-2 text-xs text-base-content/70">
                          {shot.caption}
                        </figcaption>
                      ) : null}
                    </figure>
                  ))}
                </div>
              </div>
            ) : null}
          </div>
        </section>
      ) : null}

      {event.body?.trim() ? (
        <section className="bg-base-100 page-padding py-12">
          <div className="max-w-3xl mx-auto prose dark:prose-invert prose-base">
            <LegitMarkdown>{event.body}</LegitMarkdown>
          </div>
        </section>
      ) : null}
    </div>
  );
}
