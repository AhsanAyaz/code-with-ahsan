export function isKitPath(pathname: string | null | undefined): boolean {
  if (!pathname) return false;
  return pathname === "/kits" || pathname.startsWith("/kits/");
}

export function isLinksPath(pathname: string | null | undefined): boolean {
  if (!pathname) return false;
  return pathname === "/links" || pathname.startsWith("/links/");
}

export function suppressesSiteOverlays(pathname: string | null | undefined): boolean {
  return isKitPath(pathname) || isLinksPath(pathname);
}
