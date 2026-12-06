import { NextRequest, NextResponse } from "next/server";
import { requireAdminAccess } from "@/lib/adminAccess/server";
import { db } from "@/lib/firebaseAdmin";
import {
  escapeCsvCell,
  RsvpStatusSchema,
  timestampToIso,
  type EventFunnelStats,
  type RsvpStatus,
} from "@/types/communityEvents";
import {
  getEventDocOr404,
  REGISTRATIONS_COLLECTION,
  serializeAdminRegistration,
  type AdminEventRegistration,
} from "../../shared";

type RouteContext = { params: Promise<{ eventId: string }> };

function computeFunnelStats(registrations: AdminEventRegistration[]): EventFunnelStats {
  const totalRegistered = registrations.length;
  let confirmed = 0;
  let declined = 0;
  let pendingRsvp = 0;
  let attended = 0;

  for (const reg of registrations) {
    if (reg.rsvpStatus === "confirmed") confirmed += 1;
    else if (reg.rsvpStatus === "declined") declined += 1;
    else pendingRsvp += 1;

    if (reg.attended) attended += 1;
  }

  const activeCount = Math.max(0, totalRegistered - declined);
  const showUpRatePercent = activeCount > 0 ? Math.round((attended / activeCount) * 1000) / 10 : 0;

  return {
    totalRegistered,
    confirmed,
    declined,
    pendingRsvp,
    attended,
    showUpRatePercent,
  };
}

function buildRegistrationsCsv(registrations: AdminEventRegistration[]): string {
  const headers = [
    "Name",
    "Email",
    "RSVP Status",
    "Attended",
    "First Joined At",
    "Last Joined At",
    "Join Clicks",
    "Speaker Question",
    "Registered At",
  ];

  const rows = registrations.map((reg) =>
    [
      escapeCsvCell(reg.name),
      escapeCsvCell(reg.email),
      escapeCsvCell(reg.rsvpStatus),
      escapeCsvCell(reg.attended ? "Yes" : "No"),
      escapeCsvCell(timestampToIso(reg.firstJoinedAt) ?? ""),
      escapeCsvCell(timestampToIso(reg.lastJoinedAt) ?? ""),
      escapeCsvCell(reg.joinClickCount ?? 0),
      escapeCsvCell(
        typeof reg.answers?.speakerQuestion === "string" ? reg.answers.speakerQuestion : ""
      ),
      escapeCsvCell(timestampToIso(reg.registeredAt) ?? ""),
    ].join(",")
  );

  return [headers.join(","), ...rows].join("\r\n");
}

/**
 * GET /api/admin/events/[eventId]/registrations?status=...&attended=...&q=...&format=csv
 * Returns filtered event registrations + full funnel stats as JSON, or a formula-safe CSV attachment.
 */
export async function GET(request: NextRequest, { params }: RouteContext) {
  const access = await requireAdminAccess(request, "events.registrations.read");
  if (!access.ok) return access.response;

  const { eventId } = await params;
  const loaded = await getEventDocOr404(eventId);
  if (!loaded.ok) return loaded.response;

  const searchParams = request.nextUrl.searchParams;
  const rawStatus = searchParams.get("status")?.trim();
  const rawAttended = searchParams.get("attended")?.trim();
  const rawQuery = searchParams.get("q")?.trim().toLowerCase() || "";
  const format = searchParams.get("format")?.trim().toLowerCase();

  let statusFilter: RsvpStatus | null = null;
  if (rawStatus && rawStatus !== "all") {
    const parsedStatus = RsvpStatusSchema.safeParse(rawStatus);
    if (!parsedStatus.success) {
      return NextResponse.json({ error: "Invalid status filter" }, { status: 400 });
    }
    statusFilter = parsedStatus.data;
  }

  let attendedFilter: boolean | null = null;
  if (rawAttended && rawAttended !== "all") {
    if (rawAttended === "true") attendedFilter = true;
    else if (rawAttended === "false") attendedFilter = false;
    else {
      return NextResponse.json({ error: "Invalid attended filter" }, { status: 400 });
    }
  }

  try {
    // Composite index: event_registrations (eventId ASC, registeredAt DESC)
    const snap = await db
      .collection(REGISTRATIONS_COLLECTION)
      .where("eventId", "==", eventId)
      .orderBy("registeredAt", "desc")
      .get();

    const allRegistrations = snap.docs.map((doc) =>
      serializeAdminRegistration(doc.id, (doc.data() ?? {}) as Record<string, unknown>)
    );

    const stats = computeFunnelStats(allRegistrations);

    const registrations = allRegistrations.filter((reg) => {
      if (statusFilter && reg.rsvpStatus !== statusFilter) return false;
      if (attendedFilter !== null && reg.attended !== attendedFilter) return false;
      if (rawQuery) {
        const question =
          typeof reg.answers?.speakerQuestion === "string"
            ? reg.answers.speakerQuestion.toLowerCase()
            : "";
        const matches =
          reg.name.toLowerCase().includes(rawQuery) ||
          reg.email.toLowerCase().includes(rawQuery) ||
          question.includes(rawQuery);
        if (!matches) return false;
      }
      return true;
    });

    if (format === "csv") {
      const safeSlug = (loaded.event.slug || eventId).replace(/[^a-zA-Z0-9_-]/g, "-");
      const csv = buildRegistrationsCsv(registrations);
      return new NextResponse(csv, {
        status: 200,
        headers: {
          "Content-Type": "text/csv; charset=utf-8",
          "Content-Disposition": `attachment; filename="${safeSlug}-registrations.csv"`,
          "Cache-Control": "private, no-store",
        },
      });
    }

    return NextResponse.json({ registrations, stats });
  } catch (error) {
    console.error("[admin/events/registrations] GET failed:", error);
    return NextResponse.json({ error: "Failed to fetch registrations" }, { status: 500 });
  }
}
