import Link from "next/link";
import type { EventContent } from "@/types/content";
import EventLocalTime from "./EventLocalTime";
import { getEventDisplayStatus, getStatusDisplay, isSafePublicUrl } from "./eventUtils";

interface EventCardProps {
  event: EventContent;
}

const TYPE_BADGE_CLASS: Record<string, string> = {
  workshop: "badge-info",
  hackathon: "badge-secondary",
  "tech-talk": "badge-accent",
  webinar: "badge-warning",
  conference: "badge-success",
  other: "badge-neutral",
};

function formatDate(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleDateString("en-US", { year: "numeric", month: "long", day: "numeric" });
}

export default function EventCard({ event }: EventCardProps) {
  const typeBadge = TYPE_BADGE_CLASS[event.type] ?? "badge-neutral";
  const displayStatus = getEventDisplayStatus(event);
  const { label: statusLabel, badgeClass: statusBadge } = getStatusDisplay(displayStatus);
  const detailHref = `/events/${event.slug}`;
  const formattedStart = formatDate(event.date);
  const formattedEnd = event.endDate ? formatDate(event.endDate) : null;
  const showSpotsBadge =
    event.source === "firestore" &&
    event.registrationEnabled &&
    displayStatus !== "completed" &&
    displayStatus !== "cancelled" &&
    typeof event.spotsRemaining === "number";

  return (
    <article className="card bg-base-200 border border-base-300 h-full overflow-hidden">
      {isSafePublicUrl(event.bannerImage, true) ? (
        <figure className="aspect-video w-full overflow-hidden bg-base-300">
          {/* Arbitrary portal-supplied banner URLs may come from unconfigured external hosts */}
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            src={event.bannerImage}
            alt={event.title}
            className="w-full h-full object-cover"
            loading="lazy"
          />
        </figure>
      ) : null}
      <div className="card-body">
        <div className="flex flex-wrap gap-2 mb-2">
          <span className={`badge ${typeBadge} capitalize`}>{event.type.replace("-", " ")}</span>
          <span className={`badge ${statusBadge}`}>{statusLabel}</span>
          {showSpotsBadge ? (
            event.spotsRemaining === 0 ? (
              <span className="badge badge-warning badge-outline">Registration Full</span>
            ) : (
              <span className="badge badge-outline">
                {event.spotsRemaining} {event.spotsRemaining === 1 ? "spot" : "spots"} left
              </span>
            )
          ) : null}
        </div>
        <h2 className="card-title text-base-content">{event.title}</h2>
        {event.startAt ? (
          <EventLocalTime
            startAt={event.startAt}
            endAt={event.endAt}
            timezone={event.timezone}
            compact
          />
        ) : (
          <p className="text-sm text-base-content/60">
            {formattedStart}
            {formattedEnd && formattedEnd !== formattedStart ? ` — ${formattedEnd}` : ""}
          </p>
        )}
        {event.location ? (
          <p className="text-sm text-base-content/60">📍 {event.location}</p>
        ) : null}
        {event.speaker ? <p className="text-sm text-base-content/60">🎤 {event.speaker}</p> : null}
        <p className="text-base-content/70 text-sm mt-1">{event.description}</p>
        <div className="card-actions mt-4">
          <Link href={detailHref} className="btn btn-primary btn-sm">
            View Event
          </Link>
        </div>
      </div>
    </article>
  );
}
