import { NextRequest, NextResponse } from "next/server";
import { db } from "@/lib/firebaseAdmin";
import { requireAdminAccess } from "@/lib/adminAccess/server";
import {
  parsePeriodRange,
  countMentorshipsInPeriod,
  countProjectsInPeriod,
} from "@/lib/admin-stats/periodStats";

/**
 * GET /api/mentorship/admin/stats/period?from=<ISO>&to=<ISO>  (GH#393)
 *
 * Mentorship and project lifecycle counts inside [from, to). The client sends
 * the range in the admin's local time zone, so "this month" means their month.
 * Both collections are read whole (no where clause), so no composite index is needed.
 */
export async function GET(request: NextRequest) {
  const access = await requireAdminAccess(request, "mentorship.stats.read");
  if (!access.ok) return access.response;

  const { searchParams } = new URL(request.url);
  const range = parsePeriodRange(searchParams.get("from"), searchParams.get("to"));
  if (!range) {
    return NextResponse.json(
      { error: "from and to must be valid ISO dates with from before to" },
      { status: 400 }
    );
  }

  try {
    const [sessionsSnapshot, projectsSnapshot] = await Promise.all([
      db.collection("mentorship_sessions").get(),
      db.collection("projects").get(),
    ]);

    return NextResponse.json({
      from: new Date(range.from).toISOString(),
      to: new Date(range.to).toISOString(),
      mentorships: countMentorshipsInPeriod(
        sessionsSnapshot.docs.map((d) => d.data()),
        range
      ),
      projects: countProjectsInPeriod(
        projectsSnapshot.docs.map((d) => d.data()),
        range
      ),
    });
  } catch (error) {
    console.error("Error fetching period stats:", error);
    return NextResponse.json({ error: "Failed to fetch period stats" }, { status: 500 });
  }
}
