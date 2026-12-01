import Link from "next/link";
import { isSafePublicUrl } from "@/components/events/eventUtils";
import { db } from "@/lib/firebaseAdmin";
import {
  resolveAudienceMeterUrl,
  timestampToDate,
  type CommunityEventDoc,
  type EventRegistrationDoc,
} from "@/types/communityEvents";
import JoinClient from "./JoinClient";

export const dynamic = "force-dynamic";

const COMMUNITY_EVENTS_COLLECTION = "community_events";
const REGISTRATIONS_COLLECTION = "event_registrations";
const JOIN_OPEN_BEFORE_MS = 30 * 60 * 1000;
const JOIN_CLOSE_AFTER_MS = 120 * 60 * 1000;

interface JoinPageProps {
  params: Promise<{ "event-slug": string }>;
  searchParams: Promise<{ t?: string }>;
}

type JoinPageState =
  | {
      kind: "status";
      alertClass: string;
      message: string;
      eventTitle?: string;
      feedbackUrl?: string | null;
    }
  | {
      kind: "client";
      mode: "waiting-room" | "active";
      eventTitle: string;
      startAt: string;
      endAt: string;
      timezone: string;
      opensAt?: string;
    };

async function resolveJoinPageState(slug: string, token: string): Promise<JoinPageState> {
  const trimmedSlug = slug?.trim();
  if (!trimmedSlug || !token) {
    return {
      kind: "status",
      alertClass: "alert-warning",
      message: "This join link is invalid or missing a personal access token.",
    };
  }

  const regSnap = await db
    .collection(REGISTRATIONS_COLLECTION)
    .where("joinToken", "==", token)
    .limit(1)
    .get();

  if (regSnap.empty) {
    return {
      kind: "status",
      alertClass: "alert-warning",
      message: "This join link is invalid or has expired.",
    };
  }

  const regData = regSnap.docs[0].data() as EventRegistrationDoc;
  if (!regData.eventId) {
    return {
      kind: "status",
      alertClass: "alert-warning",
      message: "This join link is invalid or has expired.",
    };
  }

  const eventSnap = await db.collection(COMMUNITY_EVENTS_COLLECTION).doc(regData.eventId).get();
  if (!eventSnap.exists) {
    return {
      kind: "status",
      alertClass: "alert-warning",
      message: "Event not found.",
    };
  }

  const eventData = {
    ...(eventSnap.data() as Omit<CommunityEventDoc, "id">),
    id: eventSnap.id,
  } as CommunityEventDoc;

  if (eventData.status === "draft") {
    return {
      kind: "status",
      alertClass: "alert-warning",
      message: "Event not found.",
    };
  }

  if (eventData.slug !== trimmedSlug) {
    return {
      kind: "status",
      alertClass: "alert-warning",
      message: "This join link does not match this event.",
    };
  }

  if (eventData.status === "cancelled") {
    return {
      kind: "status",
      alertClass: "alert-error",
      message: "This webinar was cancelled.",
      eventTitle: eventData.title,
    };
  }

  const startAt = timestampToDate(eventData.startAt);
  const endAt = timestampToDate(eventData.endAt);
  if (!startAt || !endAt) {
    return {
      kind: "status",
      alertClass: "alert-warning",
      message: "The schedule for this webinar is unavailable.",
      eventTitle: eventData.title,
    };
  }

  const nowMs = Date.now();
  const windowOpenMs = startAt.getTime() - JOIN_OPEN_BEFORE_MS;
  const windowCloseMs = endAt.getTime() + JOIN_CLOSE_AFTER_MS;

  if (nowMs > windowCloseMs) {
    const rawFeedbackUrl = resolveAudienceMeterUrl(
      eventData.audienceMeterPin,
      eventData.audienceMeterUrl
    );
    return {
      kind: "status",
      alertClass: "alert-info",
      message: "This webinar has ended.",
      eventTitle: eventData.title,
      feedbackUrl: isSafePublicUrl(rawFeedbackUrl) ? rawFeedbackUrl : null,
    };
  }

  const rawMeetLink = eventData.meetLink?.trim() ?? "";
  if (!rawMeetLink || !isSafePublicUrl(rawMeetLink)) {
    return {
      kind: "status",
      alertClass: "alert-info",
      message: "The meeting link hasn't been posted yet—check back closer to start time.",
      eventTitle: eventData.title,
    };
  }

  // Never pass meetLink in SSR props; JoinClient fetches it via POST /api/events/[slug]/join.
  const mode = nowMs < windowOpenMs ? "waiting-room" : "active";
  return {
    kind: "client",
    mode,
    eventTitle: eventData.title,
    startAt: startAt.toISOString(),
    endAt: endAt.toISOString(),
    timezone: eventData.timezone || "UTC",
    opensAt: mode === "waiting-room" ? new Date(windowOpenMs).toISOString() : undefined,
  };
}

export default async function JoinPage({ params, searchParams }: JoinPageProps) {
  const { "event-slug": slug } = await params;
  const { t } = await searchParams;
  const token = t?.trim() ?? "";
  const eventUrl = `/events/${encodeURIComponent(slug)}`;

  const state = await resolveJoinPageState(slug, token);

  if (state.kind === "status") {
    return (
      <section className="bg-base-100 page-padding py-14">
        <div className="max-w-xl mx-auto">
          <div className="card bg-base-200 border border-base-300">
            <div className="card-body space-y-4">
              {state.eventTitle ? (
                <h1 className="text-2xl font-bold text-base-content">{state.eventTitle}</h1>
              ) : null}
              <div role="alert" className={`alert ${state.alertClass}`}>
                <span>{state.message}</span>
              </div>
              <div className="flex flex-wrap gap-3">
                <Link href={eventUrl} className="btn btn-primary btn-sm">
                  View Event Page
                </Link>
                {state.feedbackUrl ? (
                  <a
                    href={state.feedbackUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="btn btn-outline btn-sm"
                  >
                    Share Session Feedback
                  </a>
                ) : null}
              </div>
            </div>
          </div>
        </div>
      </section>
    );
  }

  return (
    <section className="bg-base-100 page-padding py-14">
      <div className="max-w-xl mx-auto">
        <JoinClient
          mode={state.mode}
          slug={slug}
          token={token}
          eventTitle={state.eventTitle}
          startAt={state.startAt}
          endAt={state.endAt}
          timezone={state.timezone}
          opensAt={state.opensAt}
        />
      </div>
    </section>
  );
}
