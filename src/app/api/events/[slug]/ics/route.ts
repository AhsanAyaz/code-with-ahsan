import { NextRequest, NextResponse } from "next/server";
import { getLocalEventBySlug } from "@/lib/content/localContent";
import { generateEventIcs } from "@/lib/events/ics";
import { getPublicFirestoreEventBySlug } from "@/lib/events/store";

function getSiteUrl(): string {
  return (process.env.NEXT_PUBLIC_SITE_URL?.trim() || "https://www.codewithahsan.dev").replace(
    /\/+$/,
    ""
  );
}

function sanitizeFilenameSlug(slug: string): string {
  return slug.replace(/[^a-zA-Z0-9._-]/g, "-").replace(/^-+|-+$/g, "") || "event";
}

export async function GET(
  _request: NextRequest,
  { params }: { params: Promise<{ slug: string }> }
) {
  const { slug } = await params;
  const trimmedSlug = slug?.trim();
  if (!trimmedSlug) {
    return NextResponse.json({ error: "Event not found" }, { status: 404 });
  }

  const fsEvent = await getPublicFirestoreEventBySlug(trimmedSlug);
  const localEvent = fsEvent ? null : getLocalEventBySlug(trimmedSlug);

  if (!fsEvent && !localEvent) {
    return NextResponse.json({ error: "Event not found" }, { status: 404 });
  }

  const title = fsEvent ? fsEvent.title : localEvent!.title;
  const description = fsEvent ? fsEvent.description : localEvent!.description;
  const status = fsEvent ? fsEvent.status : localEvent!.status;
  const startRaw = fsEvent ? fsEvent.startAt : localEvent!.date;
  const endRaw = fsEvent ? fsEvent.endAt : localEvent!.endDate;
  const uid = fsEvent ? `${fsEvent.id}@codewithahsan.dev` : `${trimmedSlug}@codewithahsan.dev`;

  const startAt = new Date(startRaw);
  if (Number.isNaN(startAt.getTime())) {
    return NextResponse.json({ error: "Event schedule unavailable" }, { status: 404 });
  }

  const parsedEnd = endRaw ? new Date(endRaw) : null;
  const endAt =
    parsedEnd && !Number.isNaN(parsedEnd.getTime()) && parsedEnd.getTime() > startAt.getTime()
      ? parsedEnd
      : new Date(startAt.getTime() + 60 * 60_000);

  const locationUrl = `${getSiteUrl()}/events/${encodeURIComponent(trimmedSlug)}`;
  const fullDescription = [description?.trim(), `Event details: ${locationUrl}`]
    .filter(Boolean)
    .join("\n\n");

  // Omit organizerEmail on public .ics responses so no private host email ever leaks.
  const ics = generateEventIcs({
    uid,
    title,
    description: fullDescription,
    startAt,
    endAt,
    locationUrl,
    method: status === "cancelled" ? "CANCEL" : "REQUEST",
  });

  const safeSlug = sanitizeFilenameSlug(trimmedSlug);
  return new NextResponse(ics, {
    status: 200,
    headers: {
      "Content-Type": "text/calendar; charset=utf-8",
      "Content-Disposition": `attachment; filename="${safeSlug}.ics"`,
      "Cache-Control": "public, max-age=60, s-maxage=60",
    },
  });
}
