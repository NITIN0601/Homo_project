// @vitest-environment jsdom
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it, vi } from "vitest";

vi.mock("../core/config/env", async (original) => {
  const module = await original<typeof import("../core/config/env")>();
  return { ...module, ENV: { ...module.ENV, USE_MOCK_DATA: false } };
});

import { App } from "../app/App";

it("shows a neutral landing instead of a fabricated hospital when no partner is selected", () => {
  const html = renderToStaticMarkup(<App />);
  expect(html).toContain("Healthcare Partner Platform");
  expect(html).toContain("Sign in to access your assigned partner");
  expect(html).not.toContain("General Healthcare Hospital");
  expect(html).not.toContain("Dr. Primary Physician");
  expect(html).not.toContain("Connect on WhatsApp");
});
