// @vitest-environment jsdom
import React, { act, useState } from "react";
import { createRoot } from "react-dom/client";
import { expect, it } from "vitest";
import type { AdminCustomizationPolicy } from "../core/types/tenant";
import { AdminCustomizationPolicyFields } from "../domains/tenant-governance/components/AdminCustomizationPolicyFields";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

it("selects and clears one delegation group without changing other groups", async () => {
  let current: AdminCustomizationPolicy = { enabled: true, sections: ["branding"], features: ["enableVoiceStudio"] };
  const Editor = () => {
    const [policy, setPolicy] = useState(current);
    return <AdminCustomizationPolicyFields value={policy} onChange={(next) => { current = next; setPolicy(next); }} />;
  };
  const container = document.createElement("div");
  document.body.appendChild(container);
  const root = createRoot(container);
  await act(async () => root.render(<Editor />));
  const group = Array.from(container.querySelectorAll("h4")).find((item) => item.textContent === "Facility services")!.parentElement!.parentElement!;
  const buttons = group.querySelectorAll("button");
  act(() => buttons[0].click());
  expect(current.features).toContain("enableTelemedicine");
  expect(current.features).toContain("enableVoiceStudio");
  expect(current.sections).toEqual(["branding"]);
  act(() => buttons[1].click());
  expect(current.features).not.toContain("enableTelemedicine");
  expect(current.features).toContain("enableVoiceStudio");
  act(() => root.unmount());
  container.remove();
});
