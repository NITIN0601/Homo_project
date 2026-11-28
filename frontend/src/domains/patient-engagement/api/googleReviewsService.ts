import { apiFetch } from "../../../core/api/client/httpClient";

interface LocalizedText {
  text: string;
  languageCode: string | null;
}

export interface GoogleReview {
  name: string;
  rating: number;
  text: LocalizedText | null;
  originalText: LocalizedText | null;
  authorAttribution: { displayName: string; uri: string | null; photoUri: string | null };
  relativePublishTimeDescription: string | null;
  publishTime: string | null;
  googleMapsUri: string;
  visitDate: { year: number; month: number } | null;
}

export interface GooglePlaceReviews {
  rating: number | null;
  userRatingCount: number | null;
  googleMapsUri: string | null;
  reviews: GoogleReview[];
  attributions: { provider: string; providerUri: string | null }[];
}

export function fetchGoogleReviews(tenantId: string, signal: AbortSignal): Promise<GooglePlaceReviews> {
  return apiFetch(`/hospitals/${encodeURIComponent(tenantId)}/google-reviews`, {
    skipAuth: true,
    retries: 0,
    cache: "no-store",
    signal,
  });
}
