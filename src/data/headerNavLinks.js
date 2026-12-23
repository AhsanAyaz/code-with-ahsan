export const LINKS = {
  ANGULAR_COOKBOOK: "https://ng-cookbook.com",
  DISCORD: "https://discord.gg/KSPpuxD8SG",
};

// Base nav items — always visible
const baseNavLinks = [
  { href: "/consulting", title: "1:1 Advisory" },
  { href: "/mentorship", title: "Mentorship" },
  { href: "/projects", title: "Project Collaboration" },
  { href: "/roadmaps", title: "Roadmaps" },
  { href: "/courses", title: "Courses" },
  { href: "/books", title: "Books" },
  { href: "https://blog.codewithahsan.dev/", title: "Blog", external: true },
  { href: "/about", title: "About" },
];

// Feature-flag-gated insertions (per D-11 in .planning/phases/01-foundation-roles-array-migration/01-CONTEXT.md).
// NEXT_PUBLIC_* is inlined by Next.js at build time, so this evaluates at bundle time.
const AMBASSADORS_ENABLED = process.env.NEXT_PUBLIC_FEATURE_AMBASSADOR_PROGRAM === "true";

const headerNavLinks = AMBASSADORS_ENABLED
  ? [
      ...baseNavLinks.slice(0, 4), // 1:1 Advisory, Mentorship, Projects, Roadmaps
      { href: "/ambassadors", title: "Ambassadors" },
      ...baseNavLinks.slice(4), // Courses, Books, Blog, About
    ]
  : baseNavLinks;

// Secondary items — accessible via "More" dropdown or footer
export const MORE_LINKS = [
  { href: "/challenges", title: "Challenges" },
  { href: "/events", title: "Events" },
  { href: "/logic-buddy", title: "Logic Buddy" },
  { href: "/sponsors", title: "Sponsorships" },
  { href: LINKS.DISCORD, title: "Discord", external: true },
];

// Sketch group A — "Start learning" (GH#275)
export const START_LEARNING_LINKS = [
  { href: "/books", title: "Books" },
  { href: "/courses", title: "Courses" },
  { href: "/roadmaps", title: "Roadmap" },
  { href: "/challenges", title: "Challenges" },
  { href: "/logic-buddy", title: "Logic Buddy" },
  { href: "https://blog.codewithahsan.dev/", title: "Blog", external: true },
];

// Sketch group B — "Community Engagements" (GH#275)
export const COMMUNITY_LINKS = [
  { href: "/consulting", title: "1:1 Advisory" },
  { href: "/mentorship", title: "Mentorship" },
  { href: "/projects", title: "Project Collaboration" },
  ...(AMBASSADORS_ENABLED ? [{ href: "/ambassadors", title: "Ambassadors" }] : []),
  { href: "/events", title: "Events" },
  { href: LINKS.DISCORD, title: "Discord", external: true },
];

export default headerNavLinks;
