const GOOGLE_REVIEW_HOSTS = new Set([
  "business.google.com",
  "g.page",
  "google.com",
  "maps.app.goo.gl",
  "maps.google.com",
  "search.google.com",
  "www.google.com",
]);

export function isValidGoogleReviewUrl(value: string): boolean {
  if (!value.trim()) return true;
  try {
    const url = new URL(value.trim());
    return url.protocol === "https:" && GOOGLE_REVIEW_HOSTS.has(url.hostname.toLowerCase());
  } catch {
    return false;
  }
}
