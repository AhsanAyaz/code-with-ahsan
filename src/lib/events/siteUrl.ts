/**
 * Resolves the canonical public site origin for event URLs, emails, and calendar invites.
 */
export function getSiteUrl(): string {
  return (process.env.NEXT_PUBLIC_SITE_URL?.trim() || "https://www.codewithahsan.dev").replace(
    /\/+$/,
    ""
  );
}
