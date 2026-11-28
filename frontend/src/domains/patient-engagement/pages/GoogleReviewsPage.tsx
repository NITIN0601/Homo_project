import React, { useEffect, useState } from "react";
import { USE_MOCK_DATA } from "@core/config";
import { useTenant } from "@core/tenancy";
import { fetchGoogleReviews, type GooglePlaceReviews } from "../api/googleReviewsService";
import { GoogleReviewsCarousel } from "../components/GoogleReviewsCarousel";

type ReviewState =
  | { tenantId: string; placeId: string; status: "loading" }
  | { tenantId: string; placeId: string; status: "error"; message: string }
  | { tenantId: string; placeId: string; status: "loaded"; data: GooglePlaceReviews };

export const GoogleReviewsPage: React.FC = () => {
  const { tenant } = useTenant();
  const [state, setState] = useState<ReviewState | null>(null);
  const enabled = tenant.features.enableGoogleReviews;
  const placeId = tenant.contact.googlePlaceId?.trim();

  useEffect(() => {
    if (!enabled || !placeId || USE_MOCK_DATA) return;
    const controller = new AbortController();
    setState({ tenantId: tenant.id, placeId, status: "loading" });
    fetchGoogleReviews(tenant.id, controller.signal).then(
      (data) => {
        if (!controller.signal.aborted) {
          setState({ tenantId: tenant.id, placeId, status: "loaded", data });
        }
      },
      (error: unknown) => {
        if (!controller.signal.aborted) {
          setState({
            tenantId: tenant.id,
            placeId,
            status: "error",
            message: error instanceof Error ? error.message : "Google reviews are temporarily unavailable.",
          });
        }
      },
    );
    return () => controller.abort();
  }, [tenant.id, enabled, placeId]);

  const currentState = state?.tenantId === tenant.id && state.placeId === placeId ? state : null;
  return (
    <main className="mx-auto max-w-5xl space-y-5 px-4 py-8">
      <header>
        <h1 className="text-2xl font-bold text-stone-900">Google reviews</h1>
        <p className="mt-1 text-sm text-stone-600">Public reviews for {tenant.name}.</p>
      </header>
      {!enabled ? (
        <p>Google reviews are not enabled for this clinic.</p>
      ) : USE_MOCK_DATA ? (
        <p>Google reviews are not loaded in demo mode.</p>
      ) : !placeId ? (
        <p>This clinic has not configured its Google Place ID.</p>
      ) : !currentState || currentState.status === "loading" ? (
        <p role="status">Loading Google reviews…</p>
      ) : currentState.status === "error" ? (
        <p role="alert">{currentState.message}</p>
      ) : (
        <section className="space-y-4 rounded-2xl border border-stone-200 bg-white p-5">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              {currentState.data.rating !== null && (
                <p className="text-lg font-bold">
                  {currentState.data.rating} / 5
                  {currentState.data.userRatingCount !== null && (
                    <span className="ml-2 text-sm font-normal text-stone-600">
                      ({currentState.data.userRatingCount} ratings)
                    </span>
                  )}
                </p>
              )}
              <p className="text-sm text-stone-600">
                Up to five reviews, selected and ordered by Google Maps relevance.
              </p>
            </div>
            {currentState.data.googleMapsUri && (
              <a href={currentState.data.googleMapsUri} target="_blank" rel="noopener noreferrer" className="text-sm font-bold text-blue-700 underline">
                View all on Google Maps
              </a>
            )}
          </div>
          <GoogleReviewsCarousel key={`${tenant.id}:${placeId}`} reviews={currentState.data.reviews} />
          {currentState.data.attributions.map((attribution) => (
            <p key={`${attribution.provider}-${attribution.providerUri}`} className="text-xs text-stone-600">
              {attribution.providerUri ? (
                <a href={attribution.providerUri} target="_blank" rel="noopener noreferrer">{attribution.provider}</a>
              ) : attribution.provider}
            </p>
          ))}
          <p className="text-xs text-stone-600">
            Google does not verify reviews, but checks for and removes fake content when identified.{" "}
            <a href="https://support.google.com/contributionpolicy/answer/7422880" target="_blank" rel="noopener noreferrer" className="underline">Google’s review policy</a>
          </p>
          <img src="/google-maps-attribution.svg" alt="Google Maps" className="h-[18px] w-auto mx-[10px] mt-[10px] mb-[5px]" />
        </section>
      )}
    </main>
  );
};

export default GoogleReviewsPage;
