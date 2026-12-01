import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it, vi } from "vitest";

vi.mock("../core/config", async (original) => ({
  ...await original<typeof import("../core/config")>(),
  USE_MOCK_DATA: false,
}));
vi.mock("../domains/iam-auth/components/AuthPanel", () => ({ default: () => null }));
vi.mock("../domains/dispensary-pharmacy/components/CartIcon", () => ({ default: () => null }));

import { NavUserControls } from "../app/layout/NavUserControls";
import { VANILLA_DEFAULT_TENANT } from "../core/config/tenants/default";

it("does not offer an unscoped tenant switcher to backend-connected admins", () => {
  const markup = renderToStaticMarkup(
    <NavUserControls
      authUser={{ id: "admin", name: "Admin", initials: "A", email: "admin@example.test", role: "admin", hospital_id: "clinic-a" }}
      isSuperAdmin={false}
      isPlatformDashboard={false}
      tenant={VANILLA_DEFAULT_TENANT}
      onSetTenantId={() => {}}
      onNavigateTo={() => {}}
      isAuthModalOpen={false}
      onOpenAuthModal={() => {}}
      avatarRef={{ current: null }}
    />,
  );
  expect(markup).not.toContain("Active Hospital Facility");
  expect(markup).not.toContain("Apollo");
  expect(markup).not.toContain("Agastya");
  expect(markup).toContain('aria-label="Admin — open profile"');
  expect(markup).toContain('d="M4 6h16M4 12h16M4 18h16"');
  expect(markup).not.toContain("Doctor Voice Studio");
});
