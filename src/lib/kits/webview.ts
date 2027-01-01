const IN_APP_WEBVIEW_PATTERN = /Instagram|FBAN|FBAV/i;
const SAFE_CHECKOUT_ID_PATTERN = /^[a-zA-Z0-9_-]{1,128}$/;

export function isInAppWebView(userAgent: string | null | undefined): boolean {
  if (typeof userAgent !== "string" || userAgent.length === 0) {
    return false;
  }
  return IN_APP_WEBVIEW_PATTERN.test(userAgent);
}

export function sanitizeCheckoutId(value: string | string[] | undefined): string | undefined {
  if (typeof value !== "string") {
    return undefined;
  }
  const trimmed = value.trim();
  if (!SAFE_CHECKOUT_ID_PATTERN.test(trimmed)) {
    return undefined;
  }
  return trimmed;
}
