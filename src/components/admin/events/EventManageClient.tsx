"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { ArrowLeft, Award, ExternalLink, Mail, Pencil, Users } from "lucide-react";
import { adminFetch } from "@/lib/adminAccess/client";
import type { CommunityEventDoc } from "@/types/communityEvents";
import EventCertificatesTab from "./EventCertificatesTab";
import EventEditorForm from "./EventEditorForm";
import EventEmailsTab from "./EventEmailsTab";
import EventRegistrationsTab from "./EventRegistrationsTab";
import { EVENT_STATUS_META, extractAdminApiError, formatEventDateTime } from "./eventAdminUtils";

type ManageTab = "details" | "registrations" | "emails" | "certificates";

interface EventManageClientProps {
  eventId: string;
}

export default function EventManageClient({ eventId }: EventManageClientProps) {
  const [event, setEvent] = useState<CommunityEventDoc | null>(null);
  const [activeTab, setActiveTab] = useState<ManageTab>("details");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const fetchEvent = useCallback(async () => {
    setError(null);
    try {
      const res = await adminFetch(`/api/admin/events/${eventId}`);
      if (!res.ok) {
        setError(await extractAdminApiError(res, "Failed to load event"));
        return;
      }
      const data = (await res.json()) as { event?: CommunityEventDoc };
      if (!data.event) {
        setError("Event not found");
        return;
      }
      setEvent(data.event);
    } catch {
      setError("Network error loading event.");
    } finally {
      setLoading(false);
    }
  }, [eventId]);

  useEffect(() => {
    void fetchEvent();
  }, [fetchEvent]);

  if (loading) {
    return (
      <div className="flex justify-center py-16">
        <span className="loading loading-spinner loading-lg text-primary" />
      </div>
    );
  }

  if (error || !event) {
    return (
      <div className="space-y-4">
        <Link
          href="/admin/events"
          className="inline-flex items-center gap-1.5 text-sm text-base-content/60 hover:text-base-content"
        >
          <ArrowLeft className="w-4 h-4" />
          Back to Events
        </Link>
        <div role="alert" className="alert alert-error">
          <span>{error ?? "Event not found"}</span>
          <button type="button" className="btn btn-xs btn-ghost" onClick={() => void fetchEvent()}>
            Retry
          </button>
        </div>
      </div>
    );
  }

  const statusMeta = EVENT_STATUS_META[event.status] ?? EVENT_STATUS_META.draft;
  const showPublicLink = event.status === "published" || event.status === "completed";

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="space-y-3">
        <Link
          href="/admin/events"
          className="inline-flex items-center gap-1.5 text-sm text-base-content/60 hover:text-base-content transition-colors"
        >
          <ArrowLeft className="w-4 h-4" />
          Back to Events
        </Link>

        <div className="flex flex-col md:flex-row md:items-start md:justify-between gap-4">
          <div className="space-y-1.5">
            <div className="flex flex-wrap items-center gap-2">
              <h1 className="text-2xl sm:text-3xl font-bold">{event.title}</h1>
              <span className={`badge ${statusMeta.badgeClass}`}>{statusMeta.label}</span>
              <span className="badge badge-secondary badge-outline capitalize">
                {event.type.replace("-", " ")}
              </span>
              {!event.isVisible && <span className="badge badge-ghost">Hidden</span>}
            </div>
            <p className="text-sm text-base-content/60">
              {formatEventDateTime(event.startAt, event.timezone)} ·{" "}
              <span className="font-mono">/events/{event.slug}</span>
            </p>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            {showPublicLink && (
              <Link
                href={`/events/${event.slug}`}
                target="_blank"
                rel="noopener noreferrer"
                className="btn btn-outline btn-sm gap-1.5"
              >
                <ExternalLink className="w-4 h-4" />
                View Public Page
              </Link>
            )}
          </div>
        </div>
      </div>

      {/* Tab Navigation */}
      <div role="tablist" className="tabs tabs-boxed bg-base-200 p-1.5 w-full sm:w-fit flex-wrap">
        <button
          type="button"
          role="tab"
          aria-selected={activeTab === "details"}
          className={`tab gap-2 font-medium ${activeTab === "details" ? "tab-active bg-primary text-primary-content rounded-md" : ""}`}
          onClick={() => setActiveTab("details")}
        >
          <Pencil className="w-4 h-4" />
          Details &amp; Recap
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={activeTab === "registrations"}
          className={`tab gap-2 font-medium ${activeTab === "registrations" ? "tab-active bg-primary text-primary-content rounded-md" : ""}`}
          onClick={() => setActiveTab("registrations")}
        >
          <Users className="w-4 h-4" />
          Registrations &amp; Attendance
          <span className="badge badge-xs badge-ghost">{event.registrationCount}</span>
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={activeTab === "emails"}
          className={`tab gap-2 font-medium ${activeTab === "emails" ? "tab-active bg-primary text-primary-content rounded-md" : ""}`}
          onClick={() => setActiveTab("emails")}
        >
          <Mail className="w-4 h-4" />
          Emails &amp; Reminders
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={activeTab === "certificates"}
          className={`tab gap-2 font-medium ${activeTab === "certificates" ? "tab-active bg-primary text-primary-content rounded-md" : ""}`}
          onClick={() => setActiveTab("certificates")}
        >
          <Award className="w-4 h-4" />
          Certificates
        </button>
      </div>

      {/* Tab Content */}
      <div className={activeTab === "details" ? "block" : "hidden"}>
        <EventEditorForm key={event.id} mode="edit" event={event} onEventUpdated={setEvent} />
      </div>

      {activeTab === "registrations" && (
        <EventRegistrationsTab
          eventId={event.id}
          eventSlug={event.slug}
          eventStatus={event.status}
          onRegistrationsChanged={(nextCount) => {
            if (typeof nextCount === "number") {
              setEvent((prev) => (prev ? { ...prev, registrationCount: nextCount } : prev));
            } else {
              void fetchEvent();
            }
          }}
        />
      )}

      {activeTab === "emails" && (
        <EventEmailsTab event={event} onEventUpdated={setEvent} onRefreshEvent={fetchEvent} />
      )}

      {activeTab === "certificates" && <EventCertificatesTab event={event} />}
    </div>
  );
}
