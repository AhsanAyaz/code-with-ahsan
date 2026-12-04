/**
 * Site-wide announcement bar shown above the header (see AnnouncementBar).
 * The bar renders nothing while `href` is empty or once `endsAt` has passed.
 */
export const announcement = {
  /** Used in the localStorage dismiss key, so change it for a new announcement. */
  id: "community-survey-2027",
  text: "Help shape Code with Ahsan 2027: take our 2-min community survey",
  // TODO: survey URL to be attached before merge
  href: "",
  // 14-day window: set this to the merge date + 14 days.
  endsAt: "2026-12-18T23:59:59+05:00",
};
