import Link from "next/link";
import { db } from "@/lib/firebaseAdmin";
import { getCurrentCohortId } from "@/lib/ambassador/currentCohort";
import {
  PUBLIC_AMBASSADORS_COLLECTION,
  type CohortDoc,
  type PublicAmbassadorDoc,
} from "@/types/ambassador";
import { AMBASSADOR_COHORTS_COLLECTION } from "@/lib/ambassador/constants";
import AmbassadorCard from "@/components/ambassador/AmbassadorCard";

export const dynamic = "force-dynamic";

// NOTE: feature-flag gating is handled by src/app/ambassadors/layout.tsx.
// This page inherits the 404 when FEATURE_AMBASSADOR_PROGRAM is off.

/** Client-safe shape: PublicAmbassadorDoc minus the Firestore `updatedAt` Timestamp,
 *  which isn't a plain object and can't cross the Server→Client Component boundary. */
type PublicAmbassadorCardData = Omit<PublicAmbassadorDoc, "updatedAt">;

async function loadCohortData(): Promise<{
  cohortId: string | null;
  applicationsOpen: boolean;
  items: PublicAmbassadorCardData[];
}> {
  const cohortId = await getCurrentCohortId();
  if (!cohortId) return { cohortId: null, applicationsOpen: false, items: [] };

  const [cohortSnap, ambassadorsSnap] = await Promise.all([
    db.collection(AMBASSADOR_COHORTS_COLLECTION).doc(cohortId).get(),
    db
      .collection(PUBLIC_AMBASSADORS_COLLECTION)
      .where("active", "==", true)
      .where("cohortId", "==", cohortId)
      .orderBy("updatedAt", "asc")
      .get(),
  ]);

  const cohort = cohortSnap.data() as CohortDoc | undefined;
  const applicationsOpen =
    !!cohort &&
    cohort.applicationWindowOpen === true &&
    cohort.acceptedCount < cohort.maxSize;

  return {
    cohortId,
    applicationsOpen,
    items: ambassadorsSnap.docs.map((d) => {
      const { updatedAt: _updatedAt, ...rest } = d.data() as PublicAmbassadorDoc;
      return rest;
    }),
  };
}

export default async function AmbassadorsPage() {
  const { cohortId, applicationsOpen, items } = await loadCohortData();

  return (
    <div className="space-y-8">
      <div className="text-center space-y-4">
        <h1 className="text-4xl font-bold">
          <span className="text-primary">🎓</span> Student Ambassadors
        </h1>
        <p className="text-base-content/70 max-w-2xl mx-auto">
          Meet the students representing Code with Ahsan in this cohort.
          They are the community builders running events, writing guides,
          and helping new members get started.
        </p>
        {applicationsOpen && (
          <div className="pt-2">
            <Link
              href="/ambassadors/apply"
              className="btn btn-primary btn-lg"
            >
              Apply to become an Ambassador
            </Link>
          </div>
        )}
      </div>

      {items.length === 0 ? (
        <div className="card bg-base-100 shadow-md border border-base-200 text-center p-8 sm:p-12 max-w-xl mx-auto space-y-4">
          <div className="text-4xl">🌟</div>
          <h2 className="text-2xl font-semibold">
            There are no active ambassadors right now
          </h2>
          <p className="text-base-content/70">
            {cohortId === null
              ? "We're currently between cohorts. Check back soon or stay tuned for our next application cycle!"
              : applicationsOpen
              ? "We're currently accepting applications for the new cohort. Be among the first to represent our community!"
              : "We're preparing for the next cohort. Check back soon to meet our student ambassadors!"}
          </p>
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
          {items.map((a) => (
            <AmbassadorCard key={a.uid} ambassador={a} />
          ))}
        </div>
      )}
    </div>
  );
}
