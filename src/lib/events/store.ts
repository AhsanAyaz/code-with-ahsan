import { getLocalEventBySlug } from "@/lib/content/localContent";
import {
  timestampToDate,
  toPublicEvent,
  type CommunityEventDoc,
  type CommunityEventStatus,
  type PublicCommunityEvent,
} from "@/types/communityEvents";
import type { EventContent, EventStatus } from "@/types/content";

const COMMUNITY_EVENTS_COLLECTION = "community_events";
const PUBLIC_EVENT_STATUSES = new Set<CommunityEventStatus>([
  "published",
  "completed",
  "cancelled",
]);

function isMissingIndexError(err: unknown): boolean {
  if (!err || typeof err !== "object") return false;
  const message = "message" in err && typeof err.message === "string" ? err.message : "";
  const code = "code" in err ? err.code : undefined;
  return (
    message.includes("FAILED_PRECONDITION") ||
    message.toLowerCase().includes("requires an index") ||
    code === 9 ||
    code === "failed-precondition" ||
    code === "FAILED_PRECONDITION"
  );
}

function docToCommunityEventDoc(
  doc: FirebaseFirestore.QueryDocumentSnapshot<FirebaseFirestore.DocumentData>
): CommunityEventDoc {
  const raw = doc.data() as Omit<CommunityEventDoc, "id"> & { id?: string };
  return {
    ...raw,
    id: doc.id || raw.id || "",
  };
}

function compareStartAtDesc(a: CommunityEventDoc, b: CommunityEventDoc): number {
  const aMs = timestampToDate(a.startAt)?.getTime() ?? 0;
  const bMs = timestampToDate(b.startAt)?.getTime() ?? 0;
  if (bMs !== aMs) return bMs - aMs;
  return (b.visibilityOrder ?? 0) - (a.visibilityOrder ?? 0);
}

/**
 * Queries publicly listable Firestore `community_events` (`published`, `completed`,
 * `cancelled` with `isVisible === true`), strips all private fields via `toPublicEvent`,
 * falls back to an unordered query + in-memory sort if the composite index is still
 * building, and fails open to `[]` when Firebase Admin cannot connect (e.g., CI builds).
 */
export async function getPublicFirestoreEvents(): Promise<PublicCommunityEvent[]> {
  try {
    const { db } = await import("@/lib/firebaseAdmin");
    const baseQuery = db
      .collection(COMMUNITY_EVENTS_COLLECTION)
      .where("status", "in", ["published", "completed", "cancelled"])
      .where("isVisible", "==", true);

    let docs: FirebaseFirestore.QueryDocumentSnapshot<FirebaseFirestore.DocumentData>[];
    try {
      const snap = await baseQuery.orderBy("startAt", "desc").get();
      docs = snap.docs;
    } catch (orderError) {
      if (!isMissingIndexError(orderError)) {
        throw orderError;
      }
      console.warn(
        "[events/store] Falling back to unordered community_events query (index may still be building):",
        orderError
      );
      const snap = await baseQuery.get();
      docs = [...snap.docs].sort((a, b) =>
        compareStartAtDesc(docToCommunityEventDoc(a), docToCommunityEventDoc(b))
      );
    }

    return docs
      .map(docToCommunityEventDoc)
      .filter((doc) => PUBLIC_EVENT_STATUSES.has(doc.status) && doc.isVisible !== false)
      .map(toPublicEvent);
  } catch (error) {
    console.warn(
      "[events/store] Failed to fetch Firestore community_events; failing open to MDX only:",
      error
    );
    return [];
  }
}

/**
 * Fetches a single non-draft Firestore `community_events` document by slug and
 * sanitizes it via `toPublicEvent`. Drafts and missing slugs return `null`.
 * Fails open to `null` with a warning if Firebase Admin cannot connect.
 */
export async function getPublicFirestoreEventBySlug(
  slug: string
): Promise<PublicCommunityEvent | null> {
  const trimmed = slug.trim();
  if (!trimmed) return null;

  try {
    const { db } = await import("@/lib/firebaseAdmin");
    const snap = await db
      .collection(COMMUNITY_EVENTS_COLLECTION)
      .where("slug", "==", trimmed)
      .limit(5)
      .get();

    for (const doc of snap.docs) {
      const eventDoc = docToCommunityEventDoc(doc);
      if (PUBLIC_EVENT_STATUSES.has(eventDoc.status)) {
        return toPublicEvent(eventDoc);
      }
    }

    return null;
  } catch (error) {
    console.warn(
      `[events/store] Failed to fetch Firestore community_event "${trimmed}"; failing open:`,
      error
    );
    return null;
  }
}

function mapCommunityStatusToEventStatus(status: CommunityEventStatus): EventStatus {
  switch (status) {
    case "completed":
      return "completed";
    case "cancelled":
      return "cancelled";
    case "published":
    case "draft":
    default:
      return "upcoming";
  }
}

function formatSpeakerDisplay(ev: PublicCommunityEvent): string | null {
  const direct = ev.speaker?.trim();
  if (direct) return direct;
  if (ev.speakers && ev.speakers.length > 0) {
    return ev.speakers
      .map((s) => (s.role?.trim() ? `${s.name} (${s.role.trim()})` : s.name))
      .join(", ");
  }
  return null;
}

/**
 * Adapts a sanitized `PublicCommunityEvent` into the unified `EventContent` shape
 * consumed by `/events`, `/events/[event-slug]`, and `sitemap.ts`.
 */
export function publicCommunityEventToEventContent(ev: PublicCommunityEvent): EventContent {
  return {
    slug: ev.slug,
    title: ev.title,
    description: ev.description,
    type: ev.type,
    date: ev.startAt,
    endDate: ev.endAt || null,
    location: ev.location ?? null,
    speaker: formatSpeakerDisplay(ev),
    bannerImage: ev.bannerImageUrl ?? null,
    dedicatedRoute: null,
    isVisible: ev.isVisible,
    status: mapCommunityStatusToEventStatus(ev.status),
    visibilityOrder: ev.visibilityOrder ?? 0,
    body: ev.bodyMarkdown ?? "",
    source: "firestore",
    startAt: ev.startAt || null,
    endAt: ev.endAt || null,
    timezone: ev.timezone || null,
    registrationEnabled: ev.registrationEnabled,
    capacity: ev.capacity ?? null,
    spotsRemaining: ev.spotsRemaining ?? null,
    recapSummaryMarkdown: ev.recapSummaryMarkdown ?? null,
    screenshots: ev.screenshots ?? [],
    recordingUrls: ev.recordingUrls ?? [],
    audienceMeterFeedbackUrl: ev.audienceMeterFeedbackUrl ?? null,
  };
}

/**
 * Returns true when `slug` belongs to an existing legacy MDX event archive entry.
 */
export function isSlugTakenByMdx(slug: string): boolean {
  const trimmed = slug.trim();
  if (!trimmed) return false;
  return getLocalEventBySlug(trimmed) !== null;
}
