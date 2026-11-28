// @vitest-environment jsdom
import React, { act } from "react";
import { createRoot } from "react-dom/client";
import { describe, expect, it, vi } from "vitest";
import type { VisitSummaryRecord } from "@core/types";

vi.mock("../core/config", async (importOriginal) => {
  const original = await importOriginal<typeof import("../core/config")>();
  return { ...original, USE_MOCK_DATA: false };
});
vi.mock("@app/api/apiServiceFacade", () => ({
  api: { geo: { detect: vi.fn().mockResolvedValue(null) } },
}));

import { AppProvider, useApp } from "../app/store/AppContext";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

describe("real-data visit writes", () => {
  it("rejects before changing state or posting", async () => {
    const fetchMock = vi.fn().mockResolvedValue({ ok: false });
    vi.stubGlobal("fetch", fetchMock);
    const container = document.createElement("div");
    document.body.appendChild(container);
    const root = createRoot(container);
    let app: ReturnType<typeof useApp> | undefined;
    function Consumer() {
      app = useApp();
      return null;
    }
    await act(async () => root.render(<AppProvider><Consumer /></AppProvider>));
    if (!app) throw new Error("App context was not provided");
    const previousVisits = app.state.visitSummaries;
    const visit: VisitSummaryRecord = {
      id: "visit-a", visitDate: "2027-01-01", doctorName: "Doctor", hospitalBranch: "Clinic",
      chiefDiagnosis: "Test", symptomsObserved: [], prescribedRemedies: [], clinicalNotes: "",
      lifestyleAdvice: "", followUpDate: "",
    };
    fetchMock.mockClear();
    expect(() => app?.addVisitSummary("patient-a", visit)).toThrow("Recording clinical visits is unavailable");
    expect(app.state.visitSummaries).toBe(previousVisits);
    expect(fetchMock).not.toHaveBeenCalled();
    act(() => root.unmount());
    container.remove();
    vi.unstubAllGlobals();
  });
});
