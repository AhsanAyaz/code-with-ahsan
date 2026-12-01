import { randomUUID } from "crypto";
import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { requireAdminAccess, logAdminAction } from "@/lib/adminAccess/server";
import { db, storage } from "@/lib/firebaseAdmin";
import { FinalizeMediaSchema, type EventScreenshot } from "@/types/communityEvents";
import {
  buildPublicMediaUrl,
  deleteStorageObjectBestEffort,
  getEventDocOr404,
  isEventStoragePath,
  parseJsonBody,
  revalidateEventPaths,
  serializeCommunityEvent,
  toFirestoreTimestamp,
  validationErrorResponse,
} from "../../shared";

const MAX_SCREENSHOTS_PER_EVENT = 50;

class MediaRouteError extends Error {
  status: number;

  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

const DeleteMediaSchema = z
  .object({
    kind: z.enum(["banner", "screenshot"]),
    screenshotId: z.string().trim().min(1).optional(),
  })
  .refine((data) => data.kind !== "screenshot" || Boolean(data.screenshotId), {
    message: "screenshotId is required when kind is screenshot",
    path: ["screenshotId"],
  });

type RouteContext = { params: Promise<{ eventId: string }> };

/**
 * POST /api/admin/events/[eventId]/media
 * Verifies the uploaded Storage object exists and attaches its public download URL
 * as the event's banner or appends it to `screenshots[]`.
 */
export async function POST(request: NextRequest, { params }: RouteContext) {
  const access = await requireAdminAccess(request, "events.update");
  if (!access.ok) return access.response;

  if (!storage) {
    return NextResponse.json(
      {
        error:
          "Storage is not configured in this environment. Set NEXT_PUBLIC_FIREBASE_STORAGE_BUCKET.",
      },
      { status: 503 }
    );
  }

  const bodyResult = await parseJsonBody(request);
  if (!bodyResult.ok) return bodyResult.response;

  const parsed = FinalizeMediaSchema.safeParse(bodyResult.data);
  if (!parsed.success) {
    return validationErrorResponse(parsed.error);
  }

  const { eventId } = await params;
  const { kind, storagePath, assetId, caption } = parsed.data;

  if (!isEventStoragePath(eventId, storagePath)) {
    return NextResponse.json({ error: "Invalid storagePath for this event" }, { status: 400 });
  }

  const loaded = await getEventDocOr404(eventId);
  if (!loaded.ok) return loaded.response;

  const { ref: eventRef, event: existing } = loaded;

  try {
    const file = storage.file(storagePath);
    const [exists] = await file.exists();
    if (!exists) {
      return NextResponse.json({ error: "Uploaded file not found in storage" }, { status: 404 });
    }

    const url = buildPublicMediaUrl(storagePath, storage.name);
    const nowTs = toFirestoreTimestamp(new Date());

    if (kind === "banner") {
      if (existing.bannerStoragePath && existing.bannerStoragePath !== storagePath) {
        await deleteStorageObjectBestEffort(existing.bannerStoragePath, eventId);
      }

      await eventRef.update({
        bannerImageUrl: url,
        bannerStoragePath: storagePath,
        updatedBy: access.actor.uid,
        updatedAt: nowTs,
      });

      const refreshedSnap = await eventRef.get();
      const updatedEvent = serializeCommunityEvent(
        refreshedSnap.id,
        (refreshedSnap.data() ?? {}) as Record<string, unknown>
      );

      await logAdminAction(
        access.actor,
        "events.update",
        {
          type: "community_event",
          id: eventId,
          label: existing.title,
        },
        { mediaAction: "attach_banner", storagePath }
      );

      revalidateEventPaths(existing.slug);

      return NextResponse.json({ event: updatedEvent, url });
    }

    const derivedId =
      assetId ||
      storagePath
        .split("/")
        .pop()
        ?.replace(/\.[^.]+$/, "") ||
      randomUUID();

    const screenshot: EventScreenshot = {
      id: derivedId,
      url,
      storagePath,
      ...(caption && caption.length > 0 ? { caption } : {}),
      uploadedAt: new Date().toISOString(),
    };

    const currentEventTitle = await db.runTransaction(async (tx) => {
      const snap = await tx.get(eventRef);
      if (!snap.exists) {
        throw new MediaRouteError(404, "Event not found");
      }

      const currentEvent = serializeCommunityEvent(
        snap.id,
        (snap.data() ?? {}) as Record<string, unknown>
      );

      const nextShots = [
        ...currentEvent.screenshots.filter(
          (shot) => shot.id !== screenshot.id && shot.storagePath !== screenshot.storagePath
        ),
        screenshot,
      ];

      if (nextShots.length > MAX_SCREENSHOTS_PER_EVENT) {
        throw new MediaRouteError(
          400,
          `Maximum ${MAX_SCREENSHOTS_PER_EVENT} screenshots allowed per event`
        );
      }

      tx.update(eventRef, {
        screenshots: nextShots,
        updatedBy: access.actor.uid,
        updatedAt: nowTs,
      });

      return currentEvent.title;
    });

    const refreshedSnap = await eventRef.get();
    const updatedEvent = serializeCommunityEvent(
      refreshedSnap.id,
      (refreshedSnap.data() ?? {}) as Record<string, unknown>
    );

    await logAdminAction(
      access.actor,
      "events.update",
      {
        type: "community_event",
        id: eventId,
        label: currentEventTitle || existing.title,
      },
      { mediaAction: "attach_screenshot", screenshotId: screenshot.id, storagePath }
    );

    revalidateEventPaths(updatedEvent.slug || existing.slug);

    return NextResponse.json({ event: updatedEvent, url, screenshot });
  } catch (error) {
    if (error instanceof MediaRouteError) {
      return NextResponse.json({ error: error.message }, { status: error.status });
    }
    console.error("[admin/events/media] POST failed:", error);
    return NextResponse.json({ error: "Failed to finalize media upload" }, { status: 500 });
  }
}

/**
 * DELETE /api/admin/events/[eventId]/media
 * Removes the event's banner or a specific screenshot from Firestore and Storage (best-effort).
 */
export async function DELETE(request: NextRequest, { params }: RouteContext) {
  const access = await requireAdminAccess(request, "events.update");
  if (!access.ok) return access.response;

  const bodyResult = await parseJsonBody(request);
  if (!bodyResult.ok) return bodyResult.response;

  const parsed = DeleteMediaSchema.safeParse(bodyResult.data);
  if (!parsed.success) {
    return validationErrorResponse(parsed.error);
  }

  const { eventId } = await params;
  const loaded = await getEventDocOr404(eventId);
  if (!loaded.ok) return loaded.response;

  const { ref: eventRef, event: existing } = loaded;
  const { kind, screenshotId } = parsed.data;
  const nowTs = toFirestoreTimestamp(new Date());

  try {
    if (kind === "banner") {
      await deleteStorageObjectBestEffort(existing.bannerStoragePath, eventId);

      await eventRef.update({
        bannerImageUrl: null,
        bannerStoragePath: null,
        updatedBy: access.actor.uid,
        updatedAt: nowTs,
      });
    } else {
      const deletedTarget = await db.runTransaction(async (tx) => {
        const snap = await tx.get(eventRef);
        if (!snap.exists) {
          throw new MediaRouteError(404, "Event not found");
        }

        const currentEvent = serializeCommunityEvent(
          snap.id,
          (snap.data() ?? {}) as Record<string, unknown>
        );
        const target = currentEvent.screenshots.find((shot) => shot.id === screenshotId);
        if (!target) {
          throw new MediaRouteError(404, "Screenshot not found");
        }

        const remainingShots = currentEvent.screenshots.filter((shot) => shot.id !== screenshotId);
        tx.update(eventRef, {
          screenshots: remainingShots,
          updatedBy: access.actor.uid,
          updatedAt: nowTs,
        });

        return target;
      });

      await deleteStorageObjectBestEffort(deletedTarget.storagePath, eventId);
    }

    const refreshedSnap = await eventRef.get();
    const updatedEvent = serializeCommunityEvent(
      refreshedSnap.id,
      (refreshedSnap.data() ?? {}) as Record<string, unknown>
    );

    await logAdminAction(
      access.actor,
      "events.update",
      {
        type: "community_event",
        id: eventId,
        label: updatedEvent.title || existing.title,
      },
      { mediaAction: `delete_${kind}`, ...(screenshotId ? { screenshotId } : {}) }
    );

    revalidateEventPaths(updatedEvent.slug || existing.slug);

    return NextResponse.json({ event: updatedEvent });
  } catch (error) {
    if (error instanceof MediaRouteError) {
      return NextResponse.json({ error: error.message }, { status: error.status });
    }
    console.error("[admin/events/media] DELETE failed:", error);
    return NextResponse.json({ error: "Failed to remove media" }, { status: 500 });
  }
}
