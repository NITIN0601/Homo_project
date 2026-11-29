// @vitest-environment jsdom
import React, { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const requests = vi.hoisted(() => ({ getBookingPolicies: vi.fn() }));
vi.mock("@app/api/apiServiceFacade", () => ({ api: { appointments: requests } }));

import { BookingPolicies } from "../domains/scheduling/components/BookingPolicies";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

describe("guest booking policies", () => {
  let container: HTMLDivElement;
  let root: Root;
  const onChange = vi.fn();
  beforeEach(() => {
    vi.clearAllMocks();
    requests.getBookingPolicies.mockImplementation(async (hospitalId: string) => ({
      hospital_id: hospitalId, terms: `${hospitalId} terms`, privacy: `${hospitalId} privacy`, version: "version-a",
    }));
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
  });
  afterEach(() => { act(() => root.unmount()); container.remove(); });

  it("requires opening and accepting both facility documents", async () => {
    await act(async () => root.render(<BookingPolicies hospitalId="clinic-a" onChange={onChange} />));
    expect(container.textContent).toContain("clinic-a terms");
    expect(container.textContent).toContain("clinic-a privacy");
    const inputs = container.querySelectorAll<HTMLInputElement>('input[type="checkbox"]');
    expect(inputs[0].disabled).toBe(true);
    expect(inputs[1].disabled).toBe(true);
    const details = container.querySelectorAll("details");
    await act(async () => { details[0].open = true; details[0].dispatchEvent(new Event("toggle")); });
    await act(async () => inputs[0].click());
    expect(onChange).toHaveBeenLastCalledWith(null);
    await act(async () => { details[1].open = true; details[1].dispatchEvent(new Event("toggle")); });
    await act(async () => inputs[1].click());
    expect(onChange).toHaveBeenLastCalledWith({
      hospital_id: "clinic-a", version: "version-a", terms_accepted: true, privacy_accepted: true,
    });
    await act(async () => inputs[0].click());
    expect(onChange).toHaveBeenLastCalledWith(null);
  });

  it("clears acceptance and loads the new facility's documents", async () => {
    await act(async () => root.render(<BookingPolicies hospitalId="clinic-a" onChange={onChange} />));
    await act(async () => root.render(<BookingPolicies hospitalId="clinic-b" onChange={onChange} />));
    expect(onChange).toHaveBeenLastCalledWith(null);
    expect(container.textContent).toContain("clinic-b terms");
    expect(container.textContent).not.toContain("clinic-a terms");
    expect(container.querySelector<HTMLInputElement>("input")?.disabled).toBe(true);
  });

  it("links to the clinic policy pages without replacing the booking form or accepting policies", async () => {
    await act(async () => root.render(<BookingPolicies hospitalId="clinic-a" onChange={onChange} />));
    const links = Array.from(container.querySelectorAll<HTMLAnchorElement>("a"));
    expect(links.map((link) => link.getAttribute("href"))).toEqual(["/terms", "/privacy-policy"]);
    expect(links.every((link) => link.target === "_blank" && link.rel === "noopener noreferrer")).toBe(true);
    expect(links.every((link) => link.textContent?.includes("opens in a new tab"))).toBe(true);
    expect(Array.from(container.querySelectorAll<HTMLInputElement>("input")).every((input) => !input.checked && input.disabled)).toBe(true);
    expect(onChange).toHaveBeenLastCalledWith(null);
  });

  it("shows loading failures and permits retry", async () => {
    requests.getBookingPolicies.mockRejectedValueOnce(new Error("Policies unavailable"));
    await act(async () => root.render(<BookingPolicies hospitalId="clinic-a" onChange={onChange} />));
    expect(container.querySelector('[role="alert"]')?.textContent).toContain("Policies unavailable");
    await act(async () => container.querySelector<HTMLButtonElement>("button")!.click());
    expect(container.textContent).toContain("clinic-a terms");
    expect(onChange).toHaveBeenLastCalledWith(null);
  });

  it("preselects current recorded acceptance and lets the patient uncheck it", async () => {
    requests.getBookingPolicies.mockResolvedValue({
      hospital_id: "clinic-a", terms: "Terms", privacy: "Privacy", version: "version-a", already_accepted: true,
    });
    await act(async () => root.render(<BookingPolicies hospitalId="clinic-a" onChange={onChange} />));
    const inputs = container.querySelectorAll<HTMLInputElement>('input[type="checkbox"]');
    expect(Array.from(inputs).every((input) => input.checked && !input.disabled)).toBe(true);
    expect(onChange).toHaveBeenLastCalledWith({
      hospital_id: "clinic-a", version: "version-a", terms_accepted: true, privacy_accepted: true,
    });
    await act(async () => inputs[0].click());
    expect(onChange).toHaveBeenLastCalledWith(null);
    expect(inputs[0].disabled).toBe(true);
  });
});
