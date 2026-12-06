"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { Calendar, ExternalLink, Plus, RefreshCw, Users, Video, VideoOff } from "lucide-react";
import { adminFetch } from "@/lib/adminAccess/client";
import { useAdminAccess } from "@/lib/adminAccess/client";
import type { CommunityEventDoc, CommunityEventStatus } from "@/types/communityEvents";
import { EVENT_STATUS_META, extractAdminApiError, formatEventDateTime } from "./eventAdminUtils";

type StatusFilter = "all" | CommunityEventStatus;

const STATUS_PILLS: Array<{ value: StatusFilter; label: string }> = [
  { value: "all", label: "All" },
  { value: "draft", label: "Draft" },
  { value: "published", label: "Published" },
  { value: "completed", label: "Completed" },
  { value: "cancelled", label: "Cancelled" },
];

function getSpeakerLabel(event: CommunityEventDoc): string {
  if (event.speakers && event.speakers.length > 0) {
    return event.speakers.map((s) => s.name).join(", ");
  }
  return event.speaker?.trim() || "—";
}

export default function AdminEventsListClient() {
  const { can } = useAdminAccess();
  const [events, setEvents] = useState<CommunityEventDoc[]>([]);
  const [statusFilter, setStatusFilter] = useState<StatusFilter>("all");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const loadEvents = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await adminFetch("/api/admin/events");
      if (!res.ok) {
        setError(await extractAdminApiError(res, "Failed to load community events"));
        return;
      }
      const data = (await res.json()) as { events?: CommunityEventDoc[] };
      setEvents(Array.isArray(data.events) ? data.events : []);
    } catch {
      setError("Network error loading community events.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadEvents();
  }, [loadEvents]);

  const counts = useMemo(() => {
    const next: Record<StatusFilter, number> = {
      all: events.length,
      draft: 0,
      published: 0,
      completed: 0,
      cancelled: 0,
    };
    for (const event of events) {
      if (event.status in next) {
        next[event.status] += 1;
      }
    }
    return next;
  }, [events]);

  const filteredEvents = useMemo(() => {
    if (statusFilter === "all") return events;
    return events.filter((event) => event.status === statusFilter);
  }, [events, statusFilter]);

  return (
    <section className="space-y-4">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
        <div>
          <h2 className="text-xl font-bold">Community Events &amp; Webinars</h2>
          <p className="text-sm text-base-content/60">
            Schedule webinars, generate Google Meet links, track attendance, and publish recaps.
          </p>
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            className="btn btn-ghost btn-sm gap-1.5"
            onClick={() => void loadEvents()}
            disabled={loading}
          >
            <RefreshCw className={`w-4 h-4 ${loading ? "animate-spin" : ""}`} />
            Refresh
          </button>

          {can("events.create") && (
            <Link href="/admin/events/new" className="btn btn-primary btn-sm gap-1.5">
              <Plus className="w-4 h-4" />
              New Event
            </Link>
          )}
        </div>
      </div>

      {/* Status Filter Pills */}
      <div className="flex flex-wrap gap-2" role="tablist" aria-label="Filter events by status">
        {STATUS_PILLS.map((pill) => {
          const active = statusFilter === pill.value;
          return (
            <button
              key={pill.value}
              type="button"
              role="tab"
              aria-selected={active}
              className={`btn btn-sm rounded-full ${
                active ? "btn-primary" : "btn-ghost bg-base-200 hover:bg-base-300"
              }`}
              onClick={() => setStatusFilter(pill.value)}
            >
              <span>{pill.label}</span>
              <span
                className={`badge badge-xs ${
                  active ? "badge-primary-content text-primary" : "badge-ghost"
                }`}
              >
                {counts[pill.value]}
              </span>
            </button>
          );
        })}
      </div>

      {error && (
        <div role="alert" className="alert alert-error text-sm">
          <span>{error}</span>
          <button type="button" className="btn btn-xs btn-ghost" onClick={() => void loadEvents()}>
            Retry
          </button>
        </div>
      )}

      {loading ? (
        <div className="flex justify-center py-12 bg-base-200 rounded-box">
          <span className="loading loading-spinner loading-lg text-primary" />
        </div>
      ) : filteredEvents.length === 0 ? (
        <div className="card bg-base-200 border border-base-300">
          <div className="card-body items-center text-center py-10">
            <Calendar className="w-8 h-8 text-base-content/40" />
            <h3 className="font-semibold text-base">
              {statusFilter === "all"
                ? "No community events yet"
                : `No ${EVENT_STATUS_META[statusFilter].label.toLowerCase()} events`}
            </h3>
            <p className="text-sm text-base-content/60 max-w-md">
              {statusFilter === "all"
                ? "Create your first webinar or community workshop to generate a Meet link, accept registrations, and track attendance."
                : "Try switching status filters or creating a new event."}
            </p>
            {statusFilter === "all" && can("events.create") && (
              <Link href="/admin/events/new" className="btn btn-primary btn-sm mt-2 gap-1.5">
                <Plus className="w-4 h-4" />
                Create Event
              </Link>
            )}
          </div>
        </div>
      ) : (
        <div className="overflow-x-auto bg-base-200 border border-base-300 rounded-box">
          <table className="table w-full">
            <thead>
              <tr className="text-xs uppercase tracking-wider text-base-content/60">
                <th>Event</th>
                <th>Status</th>
                <th>Schedule</th>
                <th>Funnel (Reg / RSVP / Attended)</th>
                <th>Meet</th>
                <th className="text-right">Actions</th>
              </tr>
            </thead>
            <tbody>
              {filteredEvents.map((event) => {
                const statusMeta = EVENT_STATUS_META[event.status] ?? EVENT_STATUS_META.draft;
                const isPubliclyViewable =
                  event.status === "published" || event.status === "completed";

                return (
                  <tr key={event.id} className="hover">
                    <td className="min-w-[240px]">
                      <div className="flex flex-col gap-1">
                        <div className="flex items-center gap-2 flex-wrap">
                          <Link
                            href={`/admin/events/manage/${event.id}`}
                            className="font-bold hover:text-primary transition-colors"
                          >
                            {event.title}
                          </Link>
                          <span className="badge badge-secondary badge-xs capitalize">
                            {event.type.replace("-", " ")}
                          </span>
                          {!event.isVisible && (
                            <span className="badge badge-ghost badge-xs">Hidden</span>
                          )}
                        </div>
                        <div className="text-xs text-base-content/60 font-mono">
                          /events/{event.slug}
                        </div>
                        <div className="text-xs text-base-content/60 truncate max-w-xs">
                          Speaker: {getSpeakerLabel(event)}
                        </div>
                      </div>
                    </td>

                    <td>
                      <span className={`badge badge-sm ${statusMeta.badgeClass}`}>
                        {statusMeta.label}
                      </span>
                    </td>

                    <td className="text-sm whitespace-nowrap">
                      <div>{formatEventDateTime(event.startAt, event.timezone)}</div>
                      <div className="text-xs text-base-content/50">
                        {event.durationMinutes} min · {event.timezone}
                      </div>
                    </td>

                    <td>
                      <div className="flex items-center gap-1.5 text-sm font-medium whitespace-nowrap">
                        <Users className="w-3.5 h-3.5 text-base-content/50 shrink-0" />
                        <span title="Total registrations">
                          {event.registrationCount}
                          {event.capacity !== null ? `/${event.capacity}` : ""}
                        </span>
                        <span className="text-base-content/40">/</span>
                        <span className="text-success" title="Confirmed RSVP">
                          {event.confirmedCount}
                        </span>
                        <span className="text-base-content/40">/</span>
                        <span className="text-info" title="Attended">
                          {event.attendedCount}
                        </span>
                      </div>
                      <div className="text-xs text-base-content/50">
                        {event.declinedCount > 0
                          ? `${event.declinedCount} declined`
                          : event.registrationEnabled
                            ? "Registration open"
                            : "Registration closed"}
                      </div>
                    </td>

                    <td>
                      {event.meetLink ? (
                        <div className="flex flex-col gap-1 items-start">
                          <span className="badge badge-success badge-outline badge-sm gap-1">
                            <Video className="w-3 h-3" />
                            Meet Ready
                          </span>
                          {event.googleCalendarEventId && (
                            <span className="text-[11px] text-base-content/50">
                              Calendar linked
                            </span>
                          )}
                        </div>
                      ) : (
                        <span className="badge badge-ghost badge-sm gap-1 text-base-content/60">
                          <VideoOff className="w-3 h-3" />
                          No Meet
                        </span>
                      )}
                    </td>

                    <td className="text-right">
                      <div className="flex justify-end items-center gap-2">
                        {isPubliclyViewable && (
                          <Link
                            href={`/events/${event.slug}`}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="btn btn-ghost btn-xs gap-1"
                            title="View public event page"
                          >
                            <ExternalLink className="w-3.5 h-3.5" />
                            Public
                          </Link>
                        )}
                        <Link
                          href={`/admin/events/manage/${event.id}`}
                          className="btn btn-primary btn-xs"
                        >
                          Manage
                        </Link>
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}
