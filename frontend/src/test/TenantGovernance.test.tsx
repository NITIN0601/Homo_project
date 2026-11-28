import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import { coreFetch } from "../core/api/client/httpClient";
import { DEFAULT_NEW_TENANT_FEATURES } from "../core/config/tenants/constants";
import { ThemeProvider } from "../core/tenancy/branding/ThemeProvider";
import { FeatureToggleGroup } from "../domains/tenant-governance/components/FeatureToggleGroup";

describe("tenant governance", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("uses the selected tenant in API headers", async () => {
    renderToStaticMarkup(<ThemeProvider initialTenantId="apollo"><span /></ThemeProvider>);
    const fetchMock = vi.fn().mockResolvedValue(new Response("{}", { status: 200 }));
    vi.stubGlobal("fetch", fetchMock);
    await coreFetch("", "/test");
    const options = fetchMock.mock.calls[0][1] as RequestInit;
    expect(options.headers).toMatchObject({ "X-Tenant-ID": "apollo", "X-Hospital-ID": "apollo" });
  });

  it("disables features not delegated to an administrator", () => {
    const markup = renderToStaticMarkup(
      <FeatureToggleGroup
        features={DEFAULT_NEW_TENANT_FEATURES}
        onChange={() => {}}
        editableFeatures={["enableTelemedicine"]}
      />,
    );
    const labels = markup.match(/<label\b[\s\S]*?<\/label>/g) || [];
    const delegated = labels.find((label) => label.includes("Telemedicine &amp; Outpatient"));
    const restricted = labels.find((label) => label.includes("AI VoiceStudio"));
    expect(delegated).toBeDefined();
    expect(restricted).toBeDefined();
    expect(delegated).not.toContain('disabled=""');
    expect(restricted).toContain('disabled=""');
  });
});
