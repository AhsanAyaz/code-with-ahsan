import { describe, it, expect } from "vitest";
import {
  toMillis,
  parsePeriodRange,
  countMentorshipsInPeriod,
  countProjectsInPeriod,
} from "@/lib/admin-stats/periodStats";

const dec = parsePeriodRange("2026-12-01T00:00:00.000Z", "2027-01-01T00:00:00.000Z")!;
const inDec = new Date("2026-12-05T10:00:00Z");
const inNov = new Date("2026-11-20T10:00:00Z");
const ts = (d: Date) => ({ toMillis: () => d.getTime() });

describe("toMillis", () => {
  it("reads Firestore timestamps, Dates, strings and numbers", () => {
    expect(toMillis(ts(inDec))).toBe(inDec.getTime());
    expect(toMillis(inDec)).toBe(inDec.getTime());
    expect(toMillis(inDec.toISOString())).toBe(inDec.getTime());
    expect(toMillis(inDec.getTime())).toBe(inDec.getTime());
  });
  it("returns null for missing or invalid values", () => {
    expect(toMillis(undefined)).toBeNull();
    expect(toMillis(null)).toBeNull();
    expect(toMillis("not a date")).toBeNull();
    expect(toMillis({})).toBeNull();
  });
});

describe("parsePeriodRange", () => {
  it("rejects missing, invalid and reversed ranges", () => {
    expect(parsePeriodRange(null, "2026-12-01")).toBeNull();
    expect(parsePeriodRange("nope", "2026-12-01")).toBeNull();
    expect(parsePeriodRange("2026-12-02", "2026-12-01")).toBeNull();
  });
  it("treats the end as exclusive", () => {
    const r = parsePeriodRange("2026-12-01T00:00:00.000Z", "2026-12-02T00:00:00.000Z")!;
    expect(
      countProjectsInPeriod([{ createdAt: new Date("2026-12-02T00:00:00.000Z") }], r).proposed
    ).toBe(0);
    expect(
      countProjectsInPeriod([{ createdAt: new Date("2026-12-01T00:00:00.000Z") }], r).proposed
    ).toBe(1);
  });
});

describe("countMentorshipsInPeriod", () => {
  it("counts started, completed and ended by their own timestamps", () => {
    const sessions = [
      { status: "active", approvedAt: ts(inDec) }, // started in Dec
      { status: "completed", approvedAt: ts(inNov), completedAt: inDec }, // completed in Dec
      { status: "completed", approvedAt: ts(inDec), completedAt: inDec }, // started + completed
      { status: "cancelled", approvedAt: ts(inNov), cancelledAt: inDec }, // ended in Dec
      { status: "active", approvedAt: ts(inNov) }, // outside the period
    ];
    expect(countMentorshipsInPeriod(sessions, dec)).toEqual({ started: 2, completed: 2, ended: 1 });
  });

  it("does not count cancelled pending requests as ended mentorships", () => {
    const sessions = [
      {
        status: "cancelled",
        cancelledAt: inDec,
        cancellationReason: "auto_cancelled_mentee_matched",
      },
    ];
    expect(countMentorshipsInPeriod(sessions, dec).ended).toBe(0);
  });

  it("ignores a stale completedAt on a mentorship that is no longer completed", () => {
    expect(
      countMentorshipsInPeriod([{ status: "active", completedAt: inDec }], dec).completed
    ).toBe(0);
  });
});

describe("countProjectsInPeriod", () => {
  it("counts proposed, started, completed and declined", () => {
    const projects = [
      { status: "pending", createdAt: ts(inDec) },
      { status: "active", createdAt: ts(inNov), approvedAt: ts(inDec) },
      { status: "completed", createdAt: ts(inNov), approvedAt: ts(inNov), completedAt: ts(inDec) },
      { status: "declined", createdAt: ts(inDec), declinedAt: ts(inDec) },
      { status: "active", createdAt: ts(inNov), approvedAt: ts(inNov) },
    ];
    expect(countProjectsInPeriod(projects, dec)).toEqual({
      proposed: 2,
      started: 1,
      completed: 1,
      declined: 1,
    });
  });
});
