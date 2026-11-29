// @vitest-environment jsdom
import React, { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const fixtures = vi.hoisted(() => ({
  mockMode: false,
  tenant: {
    id: "clinic-a",
    name: "Clinic A",
    features: { enableGoogleReviews: true },
    contact: { googlePlaceId: "place-a" },
  },
  fetchReviews: vi.fn(),
}));

vi.mock("@core/config", async (original) => {
  const module = await original<typeof import("../core/config")>();
  return { ...module, get USE_MOCK_DATA() { return fixtures.mockMode; } };
});
vi.mock("@core/tenancy", () => ({ useTenant: () => ({ tenant: fixtures.tenant }) }));
vi.mock("../core/tenancy", () => ({ useTenant: () => ({ tenant: fixtures.tenant }) }));
vi.mock("../domains/patient-engagement/api/googleReviewsService", () => ({
  fetchGoogleReviews: fixtures.fetchReviews,
}));

import GoogleReviewsPage from "../domains/patient-engagement/pages/GoogleReviewsPage";
import { NavPatientLinks } from "../app/layout/NavPatientLinks";
import { getUrlForState, parseRouteFromLocation } from "../app/router/routeParser";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

const data = {
  rating: 4.5,
  userRatingCount: 12,
  googleMapsUri: "https://maps.google.com/place",
  reviews: [{
    name: "review-a",
    rating: 5,
    text: { text: "Good care", languageCode: "en" },
    originalText: { text: "Good care", languageCode: "en" },
    authorAttribution: {
      displayName: "Reviewer",
      uri: "https://maps.google.com/profile",
      photoUri: "https://example.com/avatar",
    },
    relativePublishTimeDescription: "a week ago",
    publishTime: "2026-11-20T00:00:00Z",
    googleMapsUri: "https://maps.google.com/review-a",
    visitDate: { year: 2026, month: 11 },
  }],
  attributions: [],
};

describe("Google review navigation and display", () => {
  let container: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    fixtures.mockMode = false;
    fixtures.tenant = {
      id: "clinic-a",
      name: "Clinic A",
      features: { enableGoogleReviews: true },
      contact: { googlePlaceId: "place-a" },
    };
    fixtures.fetchReviews.mockReset().mockResolvedValue(data);
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
    window.history.replaceState({}, "", "/");
  });

  it("shows a navigation item to guests and patients and supports direct links", () => {
    const navigate = vi.fn();
    act(() => root.render(<NavPatientLinks activePage="home" authUser={null} onNavigate={navigate} />));
    act(() => container.querySelector<HTMLButtonElement>("#nav-google-reviews")!.click());
    expect(navigate).toHaveBeenCalledWith("google-reviews");
    act(() => root.render(
      <NavPatientLinks
        activePage="home"
        authUser={{ id: "p1", name: "Patient", initials: "P", email: "patient@example.test", role: "patient" }}
        onNavigate={navigate}
      />,
    ));
    expect(container.querySelector("#nav-google-reviews")).not.toBeNull();
    window.history.replaceState({}, "", "/google-reviews");
    expect(parseRouteFromLocation().page).toBe("google-reviews");
    expect(getUrlForState("google-reviews")).toBe("/google-reviews");
  });

  it("shows the clinic rating, review, author and source attribution", async () => {
    await act(async () => root.render(<GoogleReviewsPage />));
    expect(fixtures.fetchReviews).toHaveBeenCalledWith("clinic-a", expect.any(AbortSignal));
    expect(container.textContent).toContain("4.5 / 5");
    expect(container.textContent).toContain("Good care");
    expect(container.textContent).toContain("Visited: 11/2026");
    expect(container.querySelector('a[href="https://maps.google.com/review-a"]')).not.toBeNull();
    expect(container.querySelector('a[href="https://maps.google.com/profile"]')).not.toBeNull();
    expect(container.querySelector('img[alt="Google Maps"]')).not.toBeNull();
  });

  it("shows fictional examples in demo mode without fetching live reviews", async () => {
    fixtures.mockMode = true;
    await act(async () => root.render(<GoogleReviewsPage />));
    expect(container.textContent).toContain("Sample reviews");
    expect(container.textContent).toContain("not patient feedback or Google reviews");
    expect(container.textContent).toContain("Live reviews are not loaded in demo mode");
    expect(fixtures.fetchReviews).not.toHaveBeenCalled();
  });

  it("cycles through sample reviews in both directions", async () => {
    fixtures.mockMode = true;
    await act(async () => root.render(<GoogleReviewsPage />));
    const next = container.querySelector<HTMLButtonElement>('button[aria-label="Next review"]')!;
    const previous = container.querySelector<HTMLButtonElement>('button[aria-label="Previous review"]')!;
    expect(container.textContent).toContain("Sample reviewer 1");
    act(() => next.click());
    expect(container.textContent).toContain("Sample reviewer 2");
    act(() => next.click());
    expect(container.textContent).toContain("Sample reviewer 1");
    act(() => previous.click());
    expect(container.textContent).toContain("Sample reviewer 2");
    expect(fixtures.fetchReviews).not.toHaveBeenCalled();
  });

  it("shows a loading placeholder while live reviews are pending", async () => {
    fixtures.fetchReviews.mockImplementationOnce(() => new Promise(() => {}));
    await act(async () => root.render(<GoogleReviewsPage />));
    expect(container.querySelector('[role="status"]')?.textContent).toContain("Loading Google reviews");
    expect(container.textContent).not.toContain("Sample reviews");
  });

  it("navigates returned reviews and filters only that selection by rating", async () => {
    fixtures.fetchReviews.mockResolvedValue({
      ...data,
      reviews: [
        data.reviews[0],
        { ...data.reviews[0], name: "review-b", rating: 3, text: { text: "Average care", languageCode: "en" } },
        { ...data.reviews[0], name: "review-c", rating: 5, text: { text: "Helpful staff", languageCode: "en" } },
      ],
    });
    await act(async () => root.render(<GoogleReviewsPage />));
    const next = () => container.querySelector<HTMLButtonElement>('button[aria-label="Next review"]')!;
    const previous = () => container.querySelector<HTMLButtonElement>('button[aria-label="Previous review"]')!;
    const filter = container.querySelector<HTMLSelectElement>("#google-review-rating-filter")!;

    expect(container.textContent).toContain("Review 1 of 3");
    act(() => next().click());
    expect(container.textContent).toContain("Average care");
    expect(container.textContent).toContain("Review 2 of 3");
    act(() => previous().click());
    expect(container.textContent).toContain("Good care");

    act(() => {
      filter.value = "5";
      filter.dispatchEvent(new Event("change", { bubbles: true }));
    });
    expect(container.textContent).toContain("Review 1 of 2");
    expect(container.textContent).toContain("Only the reviews returned by Google are filtered.");
    expect(container.textContent).toContain("4.5 / 5");
    act(() => next().click());
    expect(container.textContent).toContain("Helpful staff");
    act(() => next().click());
    expect(container.textContent).toContain("Good care");

    act(() => {
      filter.value = "1";
      filter.dispatchEvent(new Event("change", { bubbles: true }));
    });
    expect(container.textContent).toContain("No available reviews match this rating.");
    expect(container.textContent).not.toContain("Good care");
    expect(fixtures.fetchReviews).toHaveBeenCalledTimes(1);

    act(() => {
      filter.value = "all";
      filter.dispatchEvent(new Event("change", { bubbles: true }));
    });
    expect(container.textContent).toContain("Review 1 of 3");
    expect(container.textContent).toContain("Good care");
  });

  it("clears the previous tenant's reviews during a tenant switch", async () => {
    await act(async () => root.render(<GoogleReviewsPage />));
    expect(container.textContent).toContain("Good care");
    fixtures.fetchReviews.mockImplementationOnce(() => new Promise(() => {}));
    fixtures.tenant = {
      id: "clinic-b",
      name: "Clinic B",
      features: { enableGoogleReviews: true },
      contact: { googlePlaceId: "place-b" },
    };
    act(() => root.render(<GoogleReviewsPage />));
    expect(container.textContent).toContain("Clinic B");
    expect(container.textContent).toContain("Loading Google reviews");
    expect(container.textContent).not.toContain("Good care");
    expect(fixtures.fetchReviews).toHaveBeenLastCalledWith("clinic-b", expect.any(AbortSignal));
  });

  it("resets the rating filter when switching clinics", async () => {
    await act(async () => root.render(<GoogleReviewsPage />));
    const filter = container.querySelector<HTMLSelectElement>("#google-review-rating-filter")!;
    act(() => {
      filter.value = "1";
      filter.dispatchEvent(new Event("change", { bubbles: true }));
    });
    expect(container.textContent).toContain("No available reviews match this rating.");

    fixtures.tenant = {
      id: "clinic-b",
      name: "Clinic B",
      features: { enableGoogleReviews: true },
      contact: { googlePlaceId: "place-b" },
    };
    await act(async () => root.render(<GoogleReviewsPage />));
    expect(container.querySelector<HTMLSelectElement>("#google-review-rating-filter")?.value).toBe("all");
    expect(container.textContent).toContain("Good care");
  });

  it("shows provider errors rather than an empty success state", async () => {
    fixtures.fetchReviews.mockRejectedValue(new Error("Google reviews are temporarily unavailable."));
    await act(async () => root.render(<GoogleReviewsPage />));
    expect(container.querySelector('[role="alert"]')?.textContent).toContain("unavailable");
    expect(container.textContent).not.toContain("No reviews are available");
  });

  it("does not fetch reviews when the tenant has no Place ID", async () => {
    fixtures.tenant.contact.googlePlaceId = "";
    await act(async () => root.render(<GoogleReviewsPage />));
    expect(fixtures.fetchReviews).not.toHaveBeenCalled();
    expect(container.textContent).toContain("has not configured its Google Place ID");
  });
});
