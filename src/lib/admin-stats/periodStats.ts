/**
 * Admin Overview: counts of mentorship and project lifecycle events inside a
 * date range (GH#393). Pure helpers so the counting rules can be unit-tested
 * without Firestore.
 *
 * Each event is counted by the timestamp the app writes when it happens:
 *   - mentorship started   → `approvedAt` (mentor accepted, status became active)
 *   - mentorship completed → `completedAt` on a session whose status is "completed"
 *   - mentorship ended     → `cancelledAt` on a cancelled session that had started
 *                            (has `approvedAt`), so withdrawn or auto-cancelled
 *                            pending requests are not counted as ended mentorships
 *   - project proposed     → `createdAt`
 *   - project started      → `approvedAt` (admin approved, status became active)
 *   - project completed    → `completedAt` on a project whose status is "completed"
 *   - project declined     → `declinedAt` on a project whose status is "declined"
 *
 * Records written before a timestamp field existed have no value for it and are
 * not counted in any period.
 */

export interface PeriodRange {
  /** Inclusive start, epoch ms. */
  from: number;
  /** Exclusive end, epoch ms. */
  to: number;
}

export interface MentorshipPeriodStats {
  started: number;
  completed: number;
  ended: number;
}

export interface ProjectPeriodStats {
  proposed: number;
  started: number;
  completed: number;
  declined: number;
}

type Doc = Record<string, unknown>;

/** Firestore Timestamp, Date, ISO string or epoch ms → epoch ms (null if unusable). */
export function toMillis(value: unknown): number | null {
  if (value == null) return null;
  if (value instanceof Date) {
    const ms = value.getTime();
    return Number.isNaN(ms) ? null : ms;
  }
  if (typeof value === "number") return Number.isFinite(value) ? value : null;
  if (typeof value === "string") {
    const ms = Date.parse(value);
    return Number.isNaN(ms) ? null : ms;
  }
  if (
    typeof value === "object" &&
    typeof (value as { toMillis?: unknown }).toMillis === "function"
  ) {
    return (value as { toMillis: () => number }).toMillis();
  }
  return null;
}

function inRange(value: unknown, range: PeriodRange): boolean {
  const ms = toMillis(value);
  return ms !== null && ms >= range.from && ms < range.to;
}

/** Parse `from`/`to` ISO query params; null when missing or invalid. */
export function parsePeriodRange(from: string | null, to: string | null): PeriodRange | null {
  if (!from || !to) return null;
  const f = Date.parse(from);
  const t = Date.parse(to);
  if (Number.isNaN(f) || Number.isNaN(t) || f >= t) return null;
  return { from: f, to: t };
}

export function countMentorshipsInPeriod(
  sessions: Doc[],
  range: PeriodRange
): MentorshipPeriodStats {
  let started = 0;
  let completed = 0;
  let ended = 0;
  for (const s of sessions) {
    if (inRange(s.approvedAt, range)) started++;
    if (s.status === "completed" && inRange(s.completedAt, range)) completed++;
    if (s.status === "cancelled" && s.approvedAt != null && inRange(s.cancelledAt, range)) ended++;
  }
  return { started, completed, ended };
}

export function countProjectsInPeriod(projects: Doc[], range: PeriodRange): ProjectPeriodStats {
  let proposed = 0;
  let started = 0;
  let completed = 0;
  let declined = 0;
  for (const p of projects) {
    if (inRange(p.createdAt, range)) proposed++;
    if (inRange(p.approvedAt, range)) started++;
    if (p.status === "completed" && inRange(p.completedAt, range)) completed++;
    if (p.status === "declined" && inRange(p.declinedAt, range)) declined++;
  }
  return { proposed, started, completed, declined };
}
