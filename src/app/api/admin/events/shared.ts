import { revalidatePath } from "next/cache";
import { NextResponse } from "next/server";
import { Timestamp } from "firebase-admin/firestore";
import type { z } from "zod";
import { db, storage } from "@/lib/firebaseAdmin";
import { isSlugTakenByMdx } from "@/lib/events/store";
import {
  timestampToIso,
  type CommunityEventDoc,
  type CommunityEventStatus,
  type EventRecording,
  type EventRegistrationDoc,
  type EventRemindersEnabled,
  type EventRemindersSent,
  type EventScreenshot,
  type EventSpeaker,
  type RegistrationEmailsSent,
  type RsvpStatus,
} from "@/types/communityEvents";
import type { EventType } from "@/types/content";

export const COMMUNITY_EVENTS_COLLECTION = "community_events";
export const REGISTRATIONS_COLLECTION = "event_registrations";
export const BATCH_WRITE_LIMIT = 400;
export const RESCHEDULE_RESET_THRESHOLD_MS = 60 * 60 * 1000;

export type AdminEventRegistration = Omit<EventRegistrationDoc, "rsvpToken" | "joinToken">;

export function toFirestoreTimestamp(date: Date): Timestamp | Date {
  return typeof Timestamp?.fromDate === "function" ? Timestamp.fromDate(date) : date;
}

export async function parseJsonBody(
  request: Request
): Promise<{ ok: true; data: unknown } | { ok: false; response: NextResponse }> {
  try {
    const data = await request.json();
    return { ok: true, data };
  } catch {
    return {
      ok: false,
      response: NextResponse.json({ error: "Invalid JSON request body" }, { status: 400 }),
    };
  }
}

export function validationErrorResponse(error: z.ZodError): NextResponse {
  return NextResponse.json(
    { error: "Validation failed", details: error.flatten() },
    { status: 400 }
  );
}

export function normalizeNullableString(value: string | null | undefined): string | null {
  if (value === null || value === undefined) return null;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : null;
}

export function revalidateEventPaths(slug?: string | null, previousSlug?: string | null): void {
  try {
    revalidatePath("/events");
    const primary = slug?.trim();
    if (primary) {
      revalidatePath(`/events/${primary}`);
    }
    const previous = previousSlug?.trim();
    if (previous && previous !== primary) {
      revalidatePath(`/events/${previous}`);
    }
  } catch {
    // Ignore outside Next.js request lifecycle (e.g., unit tests)
  }
}

export function isStorageEmulatorMode(): boolean {
  return process.env.NODE_ENV === "development" && !!process.env.FIREBASE_STORAGE_EMULATOR_HOST;
}

export function isEventStoragePath(eventId: string, storagePath: string): boolean {
  if (!eventId || eventId.includes("/")) return false;
  const prefix = `community-events/${eventId}/`;
  if (!storagePath.startsWith(prefix) || storagePath.length <= prefix.length) {
    return false;
  }
  return (
    !storagePath.slice(prefix.length).includes("/") &&
    !storagePath.includes("..") &&
    !storagePath.includes("\\")
  );
}

export function buildPublicMediaUrl(storagePath: string, bucketName?: string | null): string {
  if (isStorageEmulatorMode()) {
    return `/api/dev/storage-download?path=${encodeURIComponent(storagePath)}`;
  }
  const bucket = bucketName || process.env.NEXT_PUBLIC_FIREBASE_STORAGE_BUCKET || "";
  return `https://firebasestorage.googleapis.com/v0/b/${encodeURIComponent(bucket)}/o/${encodeURIComponent(storagePath)}?alt=media`;
}

export async function deleteStorageObjectBestEffort(
  storagePath: string | null | undefined,
  eventId: string
): Promise<void> {
  if (!storage || !storagePath || !isEventStoragePath(eventId, storagePath)) {
    return;
  }
  try {
    await storage.file(storagePath).delete({ ignoreNotFound: true });
  } catch (err) {
    console.warn("[admin/events] Best-effort storage file delete failed:", {
      eventId,
      storagePath,
      error: err instanceof Error ? err.message : String(err),
    });
  }
}

export async function deleteEventStorageFolderBestEffort(
  eventId: string,
  knownPaths: Array<string | null | undefined>
): Promise<void> {
  if (!storage) return;

  const bucketWithDeleteFiles = storage as unknown as {
    deleteFiles?: (options: { prefix: string }) => Promise<unknown>;
  };

  if (typeof bucketWithDeleteFiles.deleteFiles === "function") {
    try {
      await bucketWithDeleteFiles.deleteFiles({ prefix: `community-events/${eventId}/` });
      return;
    } catch (err) {
      console.warn("[admin/events] deleteFiles prefix cleanup failed; falling back:", {
        eventId,
        error: err instanceof Error ? err.message : String(err),
      });
    }
  }

  const uniquePaths = [...new Set(knownPaths.filter((p): p is string => Boolean(p)))];
  await Promise.all(uniquePaths.map((p) => deleteStorageObjectBestEffort(p, eventId)));
}

export async function isSlugTaken(slug: string, excludeEventId?: string): Promise<boolean> {
  if (isSlugTakenByMdx(slug)) {
    return true;
  }

  const snap = await db
    .collection(COMMUNITY_EVENTS_COLLECTION)
    .where("slug", "==", slug)
    .limit(5)
    .get();

  return snap.docs.some((doc) => doc.id !== excludeEventId);
}

export async function commitBatchUpdates(
  updates: Array<{ ref: FirebaseFirestore.DocumentReference; data: Record<string, unknown> }>
): Promise<void> {
  for (let i = 0; i < updates.length; i += BATCH_WRITE_LIMIT) {
    const chunk = updates.slice(i, i + BATCH_WRITE_LIMIT);
    const batch = db.batch();
    for (const item of chunk) {
      batch.update(item.ref, item.data);
    }
    await batch.commit();
  }
}

export async function commitBatchDeletes(
  refs: FirebaseFirestore.DocumentReference[]
): Promise<void> {
  for (let i = 0; i < refs.length; i += BATCH_WRITE_LIMIT) {
    const chunk = refs.slice(i, i + BATCH_WRITE_LIMIT);
    const batch = db.batch();
    for (const ref of chunk) {
      batch.delete(ref);
    }
    await batch.commit();
  }
}

export function serializeCommunityEvent(
  id: string,
  raw: Record<string, unknown>
): CommunityEventDoc {
  const remindersSentRaw = (raw.remindersSent ?? {}) as Record<string, unknown>;
  const remindersEnabledRaw = (raw.remindersEnabled ?? {}) as Record<string, unknown>;

  const remindersSent: EventRemindersSent = {
    h24At: timestampToIso(remindersSentRaw.h24At as never),
    h1At: timestampToIso(remindersSentRaw.h1At as never),
    postEventAt: timestampToIso(remindersSentRaw.postEventAt as never),
    recapAt: timestampToIso(remindersSentRaw.recapAt as never),
    cancellationAt: timestampToIso(remindersSentRaw.cancellationAt as never),
  };

  const remindersEnabled: EventRemindersEnabled = {
    h24: remindersEnabledRaw.h24 !== false,
    h1: remindersEnabledRaw.h1 !== false,
    postEvent: remindersEnabledRaw.postEvent !== false,
  };

  const screenshots: EventScreenshot[] = Array.isArray(raw.screenshots)
    ? raw.screenshots.map((shot) => {
        const s = shot as Record<string, unknown>;
        return {
          id: String(s.id ?? ""),
          url: String(s.url ?? ""),
          storagePath: String(s.storagePath ?? ""),
          ...(typeof s.caption === "string" && s.caption.length > 0 ? { caption: s.caption } : {}),
          uploadedAt: timestampToIso(s.uploadedAt as never) ?? String(s.uploadedAt ?? ""),
        };
      })
    : [];

  return {
    id,
    slug: typeof raw.slug === "string" ? raw.slug : "",
    title: typeof raw.title === "string" ? raw.title : "",
    description: typeof raw.description === "string" ? raw.description : "",
    type: (typeof raw.type === "string" ? raw.type : "webinar") as EventType,
    status: (typeof raw.status === "string" ? raw.status : "draft") as CommunityEventStatus,
    isVisible: raw.isVisible !== false,
    visibilityOrder: typeof raw.visibilityOrder === "number" ? raw.visibilityOrder : 0,
    startAt: timestampToIso(raw.startAt as never) ?? "",
    endAt: timestampToIso(raw.endAt as never) ?? "",
    timezone: typeof raw.timezone === "string" ? raw.timezone : "UTC",
    durationMinutes: typeof raw.durationMinutes === "number" ? raw.durationMinutes : 60,
    location: typeof raw.location === "string" ? raw.location : null,
    speaker: typeof raw.speaker === "string" ? raw.speaker : null,
    speakers: Array.isArray(raw.speakers) ? (raw.speakers as EventSpeaker[]) : [],
    speakerEmails: Array.isArray(raw.speakerEmails)
      ? raw.speakerEmails.filter((e): e is string => typeof e === "string" && e.trim().length > 0)
      : [],
    calendarInvitedEmails: Array.isArray(raw.calendarInvitedEmails)
      ? raw.calendarInvitedEmails.filter(
          (e): e is string => typeof e === "string" && e.trim().length > 0
        )
      : [],
    speakerProposalId: typeof raw.speakerProposalId === "string" ? raw.speakerProposalId : null,
    bannerImageUrl: typeof raw.bannerImageUrl === "string" ? raw.bannerImageUrl : null,
    bannerStoragePath: typeof raw.bannerStoragePath === "string" ? raw.bannerStoragePath : null,
    bodyMarkdown: typeof raw.bodyMarkdown === "string" ? raw.bodyMarkdown : "",
    recapSummaryMarkdown:
      typeof raw.recapSummaryMarkdown === "string" ? raw.recapSummaryMarkdown : null,
    screenshots,
    recordingUrls: Array.isArray(raw.recordingUrls)
      ? (raw.recordingUrls as EventRecording[]).map((rec) => ({
          label: rec.label,
          url: rec.url,
          isPublic: rec.isPublic !== false,
        }))
      : [],
    meetLink: typeof raw.meetLink === "string" ? raw.meetLink : null,
    googleCalendarEventId:
      typeof raw.googleCalendarEventId === "string" ? raw.googleCalendarEventId : null,
    hostCalendarEmail: typeof raw.hostCalendarEmail === "string" ? raw.hostCalendarEmail : null,
    registrationEnabled: raw.registrationEnabled !== false,
    registrationClosedAt: timestampToIso(raw.registrationClosedAt as never),
    capacity: typeof raw.capacity === "number" ? raw.capacity : null,
    registrationCount: typeof raw.registrationCount === "number" ? raw.registrationCount : 0,
    confirmedCount: typeof raw.confirmedCount === "number" ? raw.confirmedCount : 0,
    declinedCount: typeof raw.declinedCount === "number" ? raw.declinedCount : 0,
    attendedCount: typeof raw.attendedCount === "number" ? raw.attendedCount : 0,
    formSchema: raw.formSchema ?? null,
    audienceMeterPin: typeof raw.audienceMeterPin === "string" ? raw.audienceMeterPin : null,
    audienceMeterUrl: typeof raw.audienceMeterUrl === "string" ? raw.audienceMeterUrl : null,
    remindersEnabled,
    remindersSent,
    createdBy: typeof raw.createdBy === "string" ? raw.createdBy : "",
    updatedBy: typeof raw.updatedBy === "string" ? raw.updatedBy : "",
    createdAt: timestampToIso(raw.createdAt as never) ?? "",
    updatedAt: timestampToIso(raw.updatedAt as never) ?? "",
  };
}

export function serializeAdminRegistration(
  id: string,
  raw: Record<string, unknown>
): AdminEventRegistration {
  const emailsSentRaw = (raw.emailsSent ?? {}) as Record<string, unknown>;
  const emailsSent: RegistrationEmailsSent = {
    confirmationAt: timestampToIso(emailsSentRaw.confirmationAt as never),
    h24At: timestampToIso(emailsSentRaw.h24At as never),
    h1At: timestampToIso(emailsSentRaw.h1At as never),
    postEventAt: timestampToIso(emailsSentRaw.postEventAt as never),
    recapAt: timestampToIso(emailsSentRaw.recapAt as never),
    cancellationAt: timestampToIso(emailsSentRaw.cancellationAt as never),
  };

  return {
    id,
    eventId: typeof raw.eventId === "string" ? raw.eventId : "",
    eventSlug: typeof raw.eventSlug === "string" ? raw.eventSlug : "",
    name: typeof raw.name === "string" ? raw.name : "",
    email: typeof raw.email === "string" ? raw.email : "",
    uid: typeof raw.uid === "string" ? raw.uid : null,
    answers:
      raw.answers && typeof raw.answers === "object" && !Array.isArray(raw.answers)
        ? (raw.answers as EventRegistrationDoc["answers"])
        : {},
    rsvpStatus: (typeof raw.rsvpStatus === "string" ? raw.rsvpStatus : "registered") as RsvpStatus,
    rsvpUpdatedAt: timestampToIso(raw.rsvpUpdatedAt as never),
    attended: raw.attended === true,
    firstJoinedAt: timestampToIso(raw.firstJoinedAt as never),
    lastJoinedAt: timestampToIso(raw.lastJoinedAt as never),
    joinClickCount: typeof raw.joinClickCount === "number" ? raw.joinClickCount : 0,
    emailsSent,
    registeredAt: timestampToIso(raw.registeredAt as never) ?? "",
    updatedAt: timestampToIso(raw.updatedAt as never) ?? "",
  };
}

export async function getEventDocOr404(eventId: string): Promise<
  | {
      ok: true;
      ref: FirebaseFirestore.DocumentReference;
      raw: Record<string, unknown>;
      event: CommunityEventDoc;
    }
  | { ok: false; response: NextResponse }
> {
  const trimmedId = eventId?.trim();
  if (!trimmedId || trimmedId.includes("/")) {
    return {
      ok: false,
      response: NextResponse.json({ error: "Event not found" }, { status: 404 }),
    };
  }

  const ref = db.collection(COMMUNITY_EVENTS_COLLECTION).doc(trimmedId);
  const snap = await ref.get();
  if (!snap.exists) {
    return {
      ok: false,
      response: NextResponse.json({ error: "Event not found" }, { status: 404 }),
    };
  }

  const raw = (snap.data() ?? {}) as Record<string, unknown>;
  return {
    ok: true,
    ref,
    raw,
    event: serializeCommunityEvent(snap.id, raw),
  };
}
