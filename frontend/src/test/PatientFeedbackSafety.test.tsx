// @vitest-environment jsdom
import React, { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const config = vi.hoisted(() => ({ useMockData: false }));
const feedbackApi = vi.hoisted(() => ({ submit: vi.fn() }));

vi.mock("@core/config", async (importOriginal) => {
  const original = await importOriginal<typeof import("../core/config")>();
  return { ...original, get USE_MOCK_DATA() { return config.useMockData; } };
});
vi.mock("@app/store", () => ({
  useAuth: () => ({ authUser: { id: "patient-1", name: "Test Patient", email: "patient@example.test" } }),
}));
vi.mock("@core/tenancy", () => ({
  useTenant: () => ({
    tenant: {
      id: "clinic-one",
      name: "Clinic One",
      features: { enableGoogleReviews: true },
      doctor: { name: "Dr. Test", title: "Physician" },
      contact: { googleReviewUrl: "https://g.page/r/example/review", phone: "+15550100" },
    },
  }),
}));
vi.mock("../domains/patient-engagement/api/feedbackService", () => ({
  feedbackService: feedbackApi,
}));

import { getCustomerFeedbackStorageKey } from "../domains/patient-engagement/model/feedback";
import { FeedbackModerationSection } from "../domains/patient-engagement/components/FeedbackModerationSection";
import { PatientFeedbackTab } from "../domains/patient-engagement/pages/PatientFeedbackTab";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

describe("patient feedback privacy and submission state", () => {
  let container: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    config.useMockData = false;
    feedbackApi.submit.mockReset().mockResolvedValue({
      id: "feedback-1",
      patientId: "patient-1",
      patientName: "Test Patient",
      rating: 5,
      status: "pending",
      topic: "Consultation",
      comments: "Private comments",
      submittedAt: "2026-11-26T17:00:00Z",
    });
    localStorage.clear();
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
    localStorage.clear();
    vi.restoreAllMocks();
  });

  const renderFeedback = () => root.render(
    <PatientFeedbackTab
      medicalFile={{ patientName: "Test Patient", visits: [] }}
      patientId="patient-1"
      onTabSwitch={vi.fn()}
      navigateTo={vi.fn()}
    />,
  );

  it("submits private feedback to the backend without saving it in browser storage", async () => {
    act(renderFeedback);

    const textarea = container.querySelector<HTMLTextAreaElement>("textarea")!;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")?.set?.call(
        textarea,
        "Private symptom observations",
      );
      textarea.dispatchEvent(new Event("input", { bubbles: true }));
      container.querySelector<HTMLButtonElement>('button[type="submit"]')!.click();
    });

    expect(feedbackApi.submit).toHaveBeenCalledWith(expect.objectContaining({
      rating: 5,
      comments: "Private symptom observations",
    }));
    expect(localStorage.length).toBe(0);
    expect(container.textContent).toContain("Your private feedback was sent to Clinic One");
    expect(container.textContent).toContain("It was not copied to Google.");
  });

  it("stores demo feedback under the active tenant without sharing it automatically", async () => {
    config.useMockData = true;
    act(renderFeedback);

    expect(container.querySelector('a[href="https://g.page/r/example/review"]')).not.toBeNull();

    const textarea = container.querySelector<HTMLTextAreaElement>("textarea")!;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")?.set?.call(
        textarea,
        "Private symptom observations",
      );
      textarea.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await act(async () => container.querySelector<HTMLButtonElement>('button[type="submit"]')!.click());

    const stored = JSON.parse(localStorage.getItem(getCustomerFeedbackStorageKey("clinic-one"))!);
    expect(stored[0]).toMatchObject({
      patientId: "patient-1",
      comments: "Private symptom observations",
    });
    expect(localStorage.getItem(getCustomerFeedbackStorageKey("clinic-two"))).toBeNull();
    expect(container.textContent).toContain("stored only in this browser");
    expect(stored[0]).not.toHaveProperty("publishedToGoogle");
  });

  it("keeps clinic moderation private and does not offer Google copying", () => {
    const feedback = {
      id: "feedback-1",
      patientId: "patient-1",
      patientName: "Test Patient",
      rating: 5,
      status: "pending" as const,
      topic: "Consultation",
      comments: "Private comments",
      submittedAt: "2026-11-26",
    };
    const props = {
      feedbackList: [feedback],
      onApproveFeedback: vi.fn(),
      onHideFeedback: vi.fn(),
      onDeleteFeedback: vi.fn(),
      onResetTenant: vi.fn(),
    };

    act(() => root.render(<FeedbackModerationSection {...props} />));
    expect(container.textContent).toContain("not published to Google");
    expect(container.textContent).not.toContain("Synced to Google");
    expect(container.querySelectorAll("button").length).toBeGreaterThan(0);
  });
});
