import { NextRequest, NextResponse } from "next/server";
import { requireAdminAccess, logAdminAction } from "@/lib/adminAccess/server";
import { renderEventCampaignEmailPreview } from "@/lib/events/email";
import { sendEventEmailCampaign } from "@/lib/events/reminders";
import { ManualEmailSchema } from "@/types/communityEvents";
import {
  getEventDocOr404,
  parseJsonBody,
  revalidateEventPaths,
  validationErrorResponse,
} from "../../shared";

type RouteContext = { params: Promise<{ eventId: string }> };

export const maxDuration = 60;

/**
 * POST /api/admin/events/[eventId]/emails
 * Admin-only manual campaign trigger or dry-run recipient count + templated email preview
 * (`h24`, `h1`, `postEvent`, `recap`).
 */
export async function POST(request: NextRequest, { params }: RouteContext) {
  const access = await requireAdminAccess(request, "events.emails.send");
  if (!access.ok) return access.response;

  const bodyResult = await parseJsonBody(request);
  if (!bodyResult.ok) return bodyResult.response;

  const parsed = ManualEmailSchema.safeParse(bodyResult.data);
  if (!parsed.success) {
    return validationErrorResponse(parsed.error);
  }

  const { eventId } = await params;
  const loaded = await getEventDocOr404(eventId);
  if (!loaded.ok) return loaded.response;

  const { event: existing } = loaded;
  if (existing.status === "cancelled") {
    return NextResponse.json(
      { error: "Cannot send reminder or recap emails for a cancelled event" },
      { status: 400 }
    );
  }

  const { kind, audience, forceResend, dryRun } = parsed.data;

  try {
    const result = await sendEventEmailCampaign(eventId, kind, {
      ...(audience ? { audience } : {}),
      forceResend,
      dryRun,
    });

    if (dryRun) {
      const preview = renderEventCampaignEmailPreview(existing, kind);
      return NextResponse.json({
        ...result,
        preview,
      });
    }

    await logAdminAction(
      access.actor,
      "events.emails.send",
      {
        type: "community_event",
        id: eventId,
        label: existing.title,
      },
      {
        kind,
        ...(audience ? { audience } : {}),
        forceResend,
        ...result,
      }
    );

    revalidateEventPaths(existing.slug);

    return NextResponse.json(result);
  } catch (error) {
    console.error("[admin/events/emails] POST failed:", error);
    return NextResponse.json({ error: "Failed to process email campaign" }, { status: 500 });
  }
}
