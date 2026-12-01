import { randomUUID } from "crypto";
import { NextRequest, NextResponse } from "next/server";
import { requireAdminAccess } from "@/lib/adminAccess/server";
import { storage } from "@/lib/firebaseAdmin";
import { ALLOWED_EVENT_IMAGE_TYPES, MediaUploadUrlSchema } from "@/types/communityEvents";
import {
  getEventDocOr404,
  isStorageEmulatorMode,
  parseJsonBody,
  validationErrorResponse,
} from "../../../shared";

const UPLOAD_URL_EXPIRY_MS = 10 * 60 * 1000; // 10 minutes

function extFromContentType(contentType: (typeof ALLOWED_EVENT_IMAGE_TYPES)[number]): string {
  switch (contentType) {
    case "image/jpeg":
      return "jpg";
    case "image/png":
      return "png";
    case "image/webp":
      return "webp";
    case "image/gif":
      return "gif";
  }
}

type RouteContext = { params: Promise<{ eventId: string }> };

/**
 * POST /api/admin/events/[eventId]/media/upload-url
 * Mints a 10-minute v4 signed PUT URL (or dev-emulator upload proxy URL)
 * for direct-to-Storage banner and screenshot uploads (max 10 MB, images only).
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

  const parsed = MediaUploadUrlSchema.safeParse(bodyResult.data);
  if (!parsed.success) {
    return validationErrorResponse(parsed.error);
  }

  const { eventId } = await params;
  const loaded = await getEventDocOr404(eventId);
  if (!loaded.ok) return loaded.response;

  const { kind, contentType } = parsed.data;
  const assetId = `${kind}-${randomUUID()}`;
  const ext = extFromContentType(contentType);
  const storagePath = `community-events/${eventId}/${assetId}.${ext}`;
  const expiresAtMs = Date.now() + UPLOAD_URL_EXPIRY_MS;

  if (isStorageEmulatorMode()) {
    return NextResponse.json({
      uploadUrl: `/api/dev/storage-upload?path=${encodeURIComponent(storagePath)}`,
      storagePath,
      assetId,
      expiresAtMs,
    });
  }

  try {
    const [url] = await storage.file(storagePath).getSignedUrl({
      version: "v4",
      action: "write",
      expires: expiresAtMs,
      contentType,
    });

    return NextResponse.json({
      uploadUrl: url,
      storagePath,
      assetId,
      expiresAtMs,
    });
  } catch (error) {
    console.error("[admin/events/media/upload-url] Failed to sign URL:", error);
    return NextResponse.json({ error: "Failed to generate upload URL" }, { status: 500 });
  }
}
