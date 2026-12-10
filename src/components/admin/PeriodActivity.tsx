"use client";

import { useEffect, useState } from "react";
import { adminFetch } from "@/lib/adminAccess/client";
import type { MentorshipPeriodStats, ProjectPeriodStats } from "@/lib/admin-stats/periodStats";

/**
 * Admin Overview: date filter for mentorship and project activity (GH#393).
 * Ranges are built in the admin's local time zone and sent as ISO instants.
 */

type Preset = "this_month" | "last_month" | "last_30_days" | "this_year" | "custom";

const PRESET_LABELS: Record<Preset, string> = {
  this_month: "This month",
  last_month: "Last month",
  last_30_days: "Last 30 days",
  this_year: "This year",
  custom: "Custom range",
};

interface PeriodResponse {
  mentorships: MentorshipPeriodStats;
  projects: ProjectPeriodStats;
}

/** "YYYY-MM-DD" in local time, for <input type="date">. */
function toDateInput(d: Date): string {
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

/** Local-time [from, to) for a preset, or for the custom start/end days (inclusive). */
function rangeFor(preset: Preset, customFrom: string, customTo: string): [Date, Date] | null {
  const now = new Date();
  const y = now.getFullYear();
  const m = now.getMonth();
  const tomorrow = new Date(y, m, now.getDate() + 1);
  switch (preset) {
    case "this_month":
      return [new Date(y, m, 1), new Date(y, m + 1, 1)];
    case "last_month":
      return [new Date(y, m - 1, 1), new Date(y, m, 1)];
    case "last_30_days":
      return [new Date(y, m, now.getDate() - 29), tomorrow];
    case "this_year":
      return [new Date(y, 0, 1), new Date(y + 1, 0, 1)];
    case "custom": {
      if (!customFrom || !customTo) return null;
      const [fy, fm, fd] = customFrom.split("-").map(Number);
      const [ty, tm, td] = customTo.split("-").map(Number);
      const from = new Date(fy, fm - 1, fd);
      const to = new Date(ty, tm - 1, td + 1);
      return from < to ? [from, to] : null;
    }
  }
}

function Stat({ label, value, desc }: { label: string; value: number; desc: string }) {
  return (
    <div className="stats shadow bg-base-100">
      <div className="stat">
        <div className="stat-title">{label}</div>
        <div className="stat-value">{value}</div>
        <div className="stat-desc">{desc}</div>
      </div>
    </div>
  );
}

export default function PeriodActivity() {
  const [preset, setPreset] = useState<Preset>("this_month");
  const [customFrom, setCustomFrom] = useState(() => {
    const now = new Date();
    return toDateInput(new Date(now.getFullYear(), now.getMonth(), 1));
  });
  const [customTo, setCustomTo] = useState(() => toDateInput(new Date()));
  const [data, setData] = useState<PeriodResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  const range = rangeFor(preset, customFrom, customTo);
  const fromIso = range?.[0].toISOString();
  const toIso = range?.[1].toISOString();

  const rangeInvalid = !fromIso || !toIso;

  useEffect(() => {
    if (!fromIso || !toIso) return;
    let cancelled = false;
    const load = async () => {
      setLoading(true);
      setError("");
      try {
        const res = await adminFetch(
          `/api/mentorship/admin/stats/period?from=${encodeURIComponent(fromIso)}&to=${encodeURIComponent(toIso)}`
        );
        const body = await res.json().catch(() => ({}));
        if (cancelled) return;
        if (!res.ok) {
          setData(null);
          setError(body.error ?? `Failed to load activity (${res.status})`);
          return;
        }
        setData(body as PeriodResponse);
      } catch {
        if (!cancelled) setError("Network error while loading activity.");
      } finally {
        if (!cancelled) setLoading(false);
      }
    };
    load();
    return () => {
      cancelled = true;
    };
  }, [fromIso, toIso]);

  return (
    <section className="space-y-4" aria-labelledby="period-activity-heading">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <h2 id="period-activity-heading" className="text-2xl font-bold">
          Activity by date
        </h2>
        <div className="flex flex-wrap items-end gap-2">
          <label className="form-control">
            <span className="label-text text-xs mb-1">Period</span>
            <select
              className="select select-bordered select-sm"
              value={preset}
              onChange={(e) => setPreset(e.target.value as Preset)}
            >
              {(Object.keys(PRESET_LABELS) as Preset[]).map((p) => (
                <option key={p} value={p}>
                  {PRESET_LABELS[p]}
                </option>
              ))}
            </select>
          </label>
          {preset === "custom" && (
            <>
              <label className="form-control">
                <span className="label-text text-xs mb-1">From</span>
                <input
                  type="date"
                  className="input input-bordered input-sm"
                  value={customFrom}
                  max={customTo || undefined}
                  onChange={(e) => setCustomFrom(e.target.value)}
                />
              </label>
              <label className="form-control">
                <span className="label-text text-xs mb-1">To</span>
                <input
                  type="date"
                  className="input input-bordered input-sm"
                  value={customTo}
                  min={customFrom || undefined}
                  onChange={(e) => setCustomTo(e.target.value)}
                />
              </label>
            </>
          )}
        </div>
      </div>

      {rangeInvalid ? (
        <div className="alert alert-warning text-sm">
          Pick a start date on or before the end date.
        </div>
      ) : (
        error && <div className="alert alert-warning text-sm">{error}</div>
      )}

      {rangeInvalid ? null : loading ? (
        <div className="flex justify-center py-8">
          <span className="loading loading-spinner loading-md text-primary"></span>
        </div>
      ) : (
        data && (
          <div className="space-y-4">
            <div>
              <h3 className="text-sm font-semibold uppercase tracking-wide text-base-content/60 mb-2">
                Mentorships
              </h3>
              <div className="grid md:grid-cols-3 gap-4">
                <Stat label="Started" value={data.mentorships.started} desc="mentor accepted" />
                <Stat label="Completed" value={data.mentorships.completed} desc="marked complete" />
                <Stat
                  label="Ended"
                  value={data.mentorships.ended}
                  desc="ended early by mentor, mentee or admin"
                />
              </div>
            </div>
            <div>
              <h3 className="text-sm font-semibold uppercase tracking-wide text-base-content/60 mb-2">
                Projects
              </h3>
              <div className="grid md:grid-cols-2 lg:grid-cols-4 gap-4">
                <Stat label="Proposed" value={data.projects.proposed} desc="submitted for review" />
                <Stat label="Started" value={data.projects.started} desc="approved by admin" />
                <Stat label="Completed" value={data.projects.completed} desc="marked complete" />
                <Stat label="Declined" value={data.projects.declined} desc="proposal declined" />
              </div>
            </div>
          </div>
        )
      )}
    </section>
  );
}
