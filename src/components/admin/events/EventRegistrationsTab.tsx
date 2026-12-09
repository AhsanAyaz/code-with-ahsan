"use client";

import { useCallback, useEffect, useState } from "react";
import { Download, EyeOff, RefreshCw, Search, UserPlus, Users } from "lucide-react";
import { adminFetch, useAdminAccess } from "@/lib/adminAccess/client";
import { useToast } from "@/contexts/ToastContext";
import { useStreamerMode } from "@/hooks/useStreamerMode";
import { getAnonymizedEmail } from "@/utils/streamer-mode";
import type {
  CommunityEventStatus,
  EventFunnelStats,
  EventRegistrationDoc,
  RegistrationEmailsSent,
  RsvpStatus,
} from "@/types/communityEvents";
import AddAttendeesModal from "./AddAttendeesModal";
import { extractAdminApiError, formatLocalTimestamp } from "./eventAdminUtils";

type AdminRegistrationRow = Omit<EventRegistrationDoc, "rsvpToken" | "joinToken">;

interface EventRegistrationsTabProps {
  eventId: string;
  eventSlug: string;
  eventStatus?: CommunityEventStatus;
  onRegistrationsChanged?: (nextRegistrationCount?: number) => void;
}

const RSVP_BADGE: Record<RsvpStatus, { label: string; badgeClass: string }> = {
  registered: { label: "Registered", badgeClass: "badge-ghost" },
  confirmed: { label: "Confirmed", badgeClass: "badge-success" },
  declined: { label: "Declined", badgeClass: "badge-error" },
};

const EMAIL_PILL_FIELDS: Array<{ key: keyof RegistrationEmailsSent; label: string }> = [
  { key: "confirmationAt", label: "Conf" },
  { key: "h24At", label: "24h" },
  { key: "h1At", label: "1h" },
  { key: "postEventAt", label: "Feedback" },
  { key: "recapAt", label: "Recap" },
  { key: "cancellationAt", label: "Cancel" },
];

const EMPTY_STATS: EventFunnelStats = {
  totalRegistered: 0,
  confirmed: 0,
  declined: 0,
  pendingRsvp: 0,
  attended: 0,
  showUpRatePercent: 0,
};

function parseCsvFilename(headerValue: string | null, fallbackSlug: string): string {
  if (headerValue) {
    const match = /filename="([^"]+)"/i.exec(headerValue);
    if (match?.[1]) return match[1];
  }
  const safe = (fallbackSlug || "event").replace(/[^a-zA-Z0-9_-]/g, "-");
  return `${safe}-registrations.csv`;
}

export default function EventRegistrationsTab({
  eventId,
  eventSlug,
  eventStatus = "published",
  onRegistrationsChanged,
}: EventRegistrationsTabProps) {
  const toast = useToast();
  const { can } = useAdminAccess();
  const { isStreamerMode } = useStreamerMode();

  const [registrations, setRegistrations] = useState<AdminRegistrationRow[]>([]);
  const [stats, setStats] = useState<EventFunnelStats>(EMPTY_STATS);
  const [statusFilter, setStatusFilter] = useState<"all" | RsvpStatus>("all");
  const [attendedFilter, setAttendedFilter] = useState<"all" | "true" | "false">("all");
  const [searchInput, setSearchInput] = useState("");
  const [debouncedQuery, setDebouncedQuery] = useState("");
  const [loading, setLoading] = useState(true);
  const [exporting, setExporting] = useState(false);
  const [importModalOpen, setImportModalOpen] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const canImport = can("events.registrations.import");
  const isCancelled = eventStatus === "cancelled";

  useEffect(() => {
    const timer = setTimeout(() => {
      setDebouncedQuery(searchInput.trim());
    }, 250);
    return () => clearTimeout(timer);
  }, [searchInput]);

  const buildQueryParams = useCallback(
    (includeCsv = false) => {
      const params = new URLSearchParams();
      if (statusFilter !== "all") params.set("status", statusFilter);
      if (attendedFilter !== "all") params.set("attended", attendedFilter);
      if (debouncedQuery) params.set("q", debouncedQuery);
      if (includeCsv) params.set("format", "csv");
      return params.toString();
    },
    [statusFilter, attendedFilter, debouncedQuery]
  );

  const loadRegistrations = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const qs = buildQueryParams(false);
      const url = `/api/admin/events/${eventId}/registrations${qs ? `?${qs}` : ""}`;
      const res = await adminFetch(url);
      if (!res.ok) {
        setError(await extractAdminApiError(res, "Failed to load registrations"));
        return;
      }
      const data = (await res.json()) as {
        registrations?: AdminRegistrationRow[];
        stats?: EventFunnelStats;
      };
      setRegistrations(Array.isArray(data.registrations) ? data.registrations : []);
      setStats(data.stats ?? EMPTY_STATS);
    } catch {
      setError("Network error loading registrations.");
    } finally {
      setLoading(false);
    }
  }, [eventId, buildQueryParams]);

  useEffect(() => {
    void loadRegistrations();
  }, [loadRegistrations]);

  const handleExportCsv = async () => {
    setExporting(true);
    try {
      const qs = buildQueryParams(true);
      const res = await adminFetch(`/api/admin/events/${eventId}/registrations?${qs}`);
      if (!res.ok) {
        toast.error(await extractAdminApiError(res, "Failed to export CSV"));
        return;
      }

      const blob = await res.blob();
      const filename = parseCsvFilename(res.headers.get("Content-Disposition"), eventSlug);
      const objectUrl = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = objectUrl;
      link.download = filename;
      document.body.appendChild(link);
      link.click();
      link.remove();
      setTimeout(() => {
        URL.revokeObjectURL(objectUrl);
      }, 1000);
      toast.success("CSV exported");
    } catch {
      toast.error("Network error exporting CSV");
    } finally {
      setExporting(false);
    }
  };

  return (
    <div className="space-y-6">
      {/* KPI Cards */}
      <div className="grid grid-cols-2 md:grid-cols-5 gap-3">
        <div className="card bg-base-200 border border-base-300">
          <div className="card-body p-4">
            <span className="text-xs uppercase tracking-wider text-base-content/60 font-semibold">
              Registered
            </span>
            <span className="text-2xl font-bold">{stats.totalRegistered}</span>
            <span className="text-xs text-base-content/50">{stats.pendingRsvp} awaiting RSVP</span>
          </div>
        </div>

        <div className="card bg-base-200 border border-base-300">
          <div className="card-body p-4">
            <span className="text-xs uppercase tracking-wider text-success/80 font-semibold">
              Confirmed RSVP
            </span>
            <span className="text-2xl font-bold text-success">{stats.confirmed}</span>
            <span className="text-xs text-base-content/50">Committed to attend</span>
          </div>
        </div>

        <div className="card bg-base-200 border border-base-300">
          <div className="card-body p-4">
            <span className="text-xs uppercase tracking-wider text-error/80 font-semibold">
              Declined
            </span>
            <span className="text-2xl font-bold text-error">{stats.declined}</span>
            <span className="text-xs text-base-content/50">Excluded from reminders</span>
          </div>
        </div>

        <div className="card bg-base-200 border border-base-300">
          <div className="card-body p-4">
            <span className="text-xs uppercase tracking-wider text-info/80 font-semibold">
              Attended
            </span>
            <span className="text-2xl font-bold text-info">{stats.attended}</span>
            <span className="text-xs text-base-content/50">Clicked tracked Join link</span>
          </div>
        </div>

        <div className="card bg-base-200 border border-base-300 col-span-2 md:col-span-1">
          <div className="card-body p-4">
            <span className="text-xs uppercase tracking-wider text-primary font-semibold">
              Show-up Rate
            </span>
            <span className="text-2xl font-bold text-primary">{stats.showUpRatePercent}%</span>
            <span className="text-xs text-base-content/50">Attended / active reg.</span>
          </div>
        </div>
      </div>

      {/* Filters & Actions */}
      <div className="card bg-base-200 border border-base-300">
        <div className="card-body p-4 flex flex-col lg:flex-row lg:items-center gap-3 justify-between">
          <div className="flex flex-col sm:flex-row flex-1 gap-3">
            <label className="input input-bordered input-sm flex items-center gap-2 flex-1 max-w-md">
              <Search className="w-4 h-4 text-base-content/50" />
              <input
                type="text"
                className="grow"
                placeholder="Search name, email, or speaker question..."
                value={searchInput}
                onChange={(e) => setSearchInput(e.target.value)}
              />
            </label>

            <select
              className="select select-bordered select-sm"
              aria-label="Filter by RSVP status"
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value as "all" | RsvpStatus)}
            >
              <option value="all">All RSVP Statuses</option>
              <option value="registered">Registered (Pending)</option>
              <option value="confirmed">Confirmed</option>
              <option value="declined">Declined</option>
            </select>

            <select
              className="select select-bordered select-sm"
              aria-label="Filter by attendance"
              value={attendedFilter}
              onChange={(e) => setAttendedFilter(e.target.value as "all" | "true" | "false")}
            >
              <option value="all">All Attendance</option>
              <option value="true">Attended</option>
              <option value="false">Not Attended</option>
            </select>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            {isStreamerMode && (
              <span className="badge badge-warning badge-sm gap-1">
                <EyeOff className="w-3 h-3" />
                Streamer Mode
              </span>
            )}

            {canImport && (
              <button
                type="button"
                className="btn btn-primary btn-sm gap-1.5"
                onClick={() => setImportModalOpen(true)}
                disabled={isCancelled}
                title={
                  isCancelled
                    ? "Cannot add attendees to a cancelled event"
                    : "Add individual attendees or import a CSV"
                }
              >
                <UserPlus className="w-4 h-4" />
                Add Attendees
              </button>
            )}

            <button
              type="button"
              className="btn btn-ghost btn-sm gap-1.5"
              onClick={() => void loadRegistrations()}
              disabled={loading}
            >
              <RefreshCw className={`w-4 h-4 ${loading ? "animate-spin" : ""}`} />
              Refresh
            </button>

            <button
              type="button"
              className="btn btn-outline btn-sm gap-1.5"
              onClick={() => void handleExportCsv()}
              disabled={exporting}
            >
              {exporting ? (
                <span className="loading loading-spinner loading-xs" />
              ) : (
                <Download className="w-4 h-4" />
              )}
              Export CSV
            </button>
          </div>
        </div>
      </div>

      {error && (
        <div role="alert" className="alert alert-error text-sm">
          <span>{error}</span>
          <button
            type="button"
            className="btn btn-xs btn-ghost"
            onClick={() => void loadRegistrations()}
          >
            Retry
          </button>
        </div>
      )}

      {loading ? (
        <div className="flex justify-center py-12 bg-base-200 rounded-box">
          <span className="loading loading-spinner loading-lg text-primary" />
        </div>
      ) : registrations.length === 0 ? (
        <div className="card bg-base-200 border border-base-300">
          <div className="card-body items-center text-center py-10">
            <Users className="w-8 h-8 text-base-content/40" />
            <h3 className="font-semibold text-base">No matching registrations</h3>
            <p className="text-sm text-base-content/60">
              {stats.totalRegistered === 0
                ? "Nobody has registered for this event yet."
                : "Try clearing your search or changing the RSVP / attendance filters."}
            </p>
          </div>
        </div>
      ) : (
        <div className="overflow-x-auto bg-base-200 border border-base-300 rounded-box">
          <table className="table table-sm w-full">
            <thead>
              <tr className="text-xs uppercase tracking-wider text-base-content/60">
                <th>Attendee</th>
                <th>RSVP</th>
                <th>Attendance</th>
                <th>Speaker Question</th>
                <th>Emails Sent</th>
                <th>Registered</th>
              </tr>
            </thead>
            <tbody>
              {registrations.map((reg) => {
                const rsvpMeta = RSVP_BADGE[reg.rsvpStatus] ?? RSVP_BADGE.registered;
                const displayEmail = getAnonymizedEmail(reg.email, reg.id, isStreamerMode);
                const question =
                  typeof reg.answers?.speakerQuestion === "string"
                    ? reg.answers.speakerQuestion.trim()
                    : "";

                return (
                  <tr key={reg.id} className="hover">
                    <td>
                      <div className="font-semibold">{reg.name || "—"}</div>
                      <div className="font-mono text-xs text-base-content/60">{displayEmail}</div>
                    </td>

                    <td>
                      <span className={`badge badge-sm ${rsvpMeta.badgeClass}`}>
                        {rsvpMeta.label}
                      </span>
                    </td>

                    <td>
                      {reg.attended ? (
                        <div className="space-y-0.5">
                          <span className="badge badge-success badge-sm">Attended</span>
                          <div className="text-[11px] text-base-content/60">
                            {reg.joinClickCount} click{reg.joinClickCount === 1 ? "" : "s"}
                            {reg.firstJoinedAt
                              ? ` · ${formatLocalTimestamp(reg.firstJoinedAt, "—")}`
                              : ""}
                          </div>
                        </div>
                      ) : (
                        <span className="badge badge-ghost badge-sm">No</span>
                      )}
                    </td>

                    <td className="max-w-xs">
                      {question ? (
                        <p className="text-xs text-base-content/80 whitespace-pre-wrap break-words">
                          {question}
                        </p>
                      ) : (
                        <span className="text-xs text-base-content/40">—</span>
                      )}
                    </td>

                    <td>
                      <div className="flex flex-wrap gap-1 max-w-[180px]">
                        {EMAIL_PILL_FIELDS.filter((f) => Boolean(reg.emailsSent?.[f.key])).map(
                          (f) => (
                            <span
                              key={f.key}
                              className="badge badge-xs badge-outline"
                              title={formatLocalTimestamp(reg.emailsSent?.[f.key])}
                            >
                              {f.label}
                            </span>
                          )
                        )}
                      </div>
                    </td>

                    <td className="text-xs text-base-content/60 whitespace-nowrap">
                      {formatLocalTimestamp(reg.registeredAt, "—")}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}

      {canImport && (
        <AddAttendeesModal
          eventId={eventId}
          eventStatus={eventStatus}
          open={importModalOpen}
          onClose={() => setImportModalOpen(false)}
          onImported={(nextCount) => {
            void loadRegistrations();
            onRegistrationsChanged?.(nextCount);
          }}
        />
      )}
    </div>
  );
}
