import Link from "next/link";
import { notFound } from "next/navigation";
import { getPublicFirestoreEventBySlug } from "@/lib/events/store";
import RsvpClient from "./RsvpClient";

export const dynamic = "force-dynamic";

interface RsvpPageProps {
  params: Promise<{ "event-slug": string }>;
  searchParams: Promise<{ t?: string; choice?: string }>;
}

export default async function RsvpPage({ params, searchParams }: RsvpPageProps) {
  const { "event-slug": slug } = await params;
  const { t, choice } = await searchParams;
  const token = t?.trim() ?? "";

  const event = await getPublicFirestoreEventBySlug(slug);
  if (!event) {
    notFound();
  }

  const eventUrl = `/events/${encodeURIComponent(slug)}`;

  return (
    <section className="bg-base-100 page-padding py-14">
      <div className="max-w-xl mx-auto">
        {event.status === "cancelled" ? (
          <div className="card bg-base-200 border border-base-300">
            <div className="card-body space-y-4">
              <div role="alert" className="alert alert-error">
                <span>This webinar was cancelled.</span>
              </div>
              <p className="text-sm text-base-content/70">{event.title}</p>
              <div>
                <Link href={eventUrl} className="btn btn-primary btn-sm">
                  View Event Page
                </Link>
              </div>
            </div>
          </div>
        ) : !token || (choice !== "confirmed" && choice !== "declined") ? (
          <div className="card bg-base-200 border border-base-300">
            <div className="card-body space-y-4">
              <div role="alert" className="alert alert-warning">
                <span>This RSVP link is invalid or incomplete.</span>
              </div>
              <p className="text-sm text-base-content/70">{event.title}</p>
              <div>
                <Link href={eventUrl} className="btn btn-primary btn-sm">
                  Go to Event Page
                </Link>
              </div>
            </div>
          </div>
        ) : (
          <RsvpClient
            slug={slug}
            token={token}
            initialChoice={choice}
            eventTitle={event.title}
          />
        )}
      </div>
    </section>
  );
}
