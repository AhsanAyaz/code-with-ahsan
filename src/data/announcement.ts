/**
 * Site-wide announcement bar shown above the header (see AnnouncementBar).
 * The bar renders nothing while `href` is empty or once `endsAt` has passed.
 */
export const announcement = {
  /** Used in the localStorage dismiss key, so change it for a new announcement. */
  id: "community-survey-2027",
  text: "Help shape Code with Ahsan in 2027! Tell us what workshops, bootcamps & AI topics you want next (takes < 3 mins)",
  href: "https://forms.gle/6fAKjkCtaiRYzDv58",
  // 14-day window: set this to the merge date + 14 days.
  endsAt: "2026-12-24T23:59:59+05:00",
};
