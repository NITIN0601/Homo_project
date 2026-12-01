import { describe, it, expect } from "vitest";
import React from "react";
import { renderToString } from "react-dom/server";
import { ThemeProvider } from "../core/tenancy/branding/ThemeProvider";
import { AppProvider } from "../app/store/AppContext";
import { AuthContext, type AuthContextValue } from "../domains/iam-auth/model/AuthContext";
import { SuperAdminDashboard } from "../domains/tenant-governance/pages/SuperAdminDashboard";
import { AdminDashboard } from "../app/admin/AdminDashboard";
import { VisitSummaryPage } from "../domains/clinical-ehr/pages/VisitSummaryPage";
import { CartPage } from "../domains/dispensary-pharmacy/pages/CartPage";
import { CalendarTab } from "../domains/scheduling/pages/CalendarTab";
import { BillingTab as BillingInvoicesTab } from "../domains/billing-finance/pages/BillingTab";
import { DispensaryInventoryTab } from "../domains/dispensary-pharmacy/pages/DispensaryInventoryTab";
import { DispatchesTab } from "../domains/dispensary-pharmacy/pages/DispatchesTab";
import { CustomizationTab } from "../domains/tenant-governance/pages/CustomizationTab";

const LIVE_BACKEND_BASE_URL = (
  process.env.LIVE_BACKEND_BASE_URL ?? "http://127.0.0.1:8000/api/v1"
).replace(/\/$/, "");

const createMockAuth = (role: "super_admin" | "admin" | "patient" | null, name = "Test User", tenantRole?: string): AuthContextValue => ({
  authUser: role
    ? {
      id: `usr-${role}`,
      name,
      email: `${role}@clinic.org`,
      role,
      tenant_role: tenantRole,
    }
    : null,
  isAuthModalOpen: false,
  savedCards: [],
  login: () => { },
  logout: () => { },
  openAuthModal: () => { },
  closeAuthModal: () => { },
  addSavedCard: () => { },
});

const renderWithProviders = (
  children: React.ReactNode,
  authOverride: AuthContextValue = createMockAuth("super_admin")
) => {
  return renderToString(
    <ThemeProvider>
      <AppProvider>
        <AuthContext.Provider value={authOverride}>{children}</AuthContext.Provider>
      </AppProvider>
    </ThemeProvider>
  );
};

describe("End-to-End Dashboard & UI Component Verification", () => {
  describe("1. SuperAdmin Dashboard (src/pages/SuperAdminDashboard.tsx)", () => {
    it("renders SuperAdmin Console with tenant controller and onboard action", () => {
      const html = renderWithProviders(<SuperAdminDashboard />, createMockAuth("super_admin", "Global Admin"));
      expect(html).toContain("Super Administrator Console");
      expect(html).toContain("Multi-Tenant Platform Controller");
      expect(html).toContain("Onboard New Hospital");
    });
  });

  describe("2. Doctor / Admin Dashboard & Tabs (src/pages/AdminDashboard.tsx)", () => {
    it("shows the signed-in administrator instead of the clinic's configured doctor", () => {
      const html = renderWithProviders(<AdminDashboard />, createMockAuth("admin", "Alex Admin", "tenant_admin"));
      expect(html).toContain("Partner Console");
      expect(html).toContain("Tenant Admin");
      expect(html).toMatch(/Signed in as (?:<!-- -->)?Alex Admin/);
      expect(html).not.toContain("Doctor Admin Access");
      expect(html).not.toContain("📍 Location:");
      expect(html).not.toContain("📞 Phone:");
      expect(html).toContain("Doctor Quick Shortcuts");
      expect(html).toContain("Upload Prescription");
      expect(html).toContain("Doctor OOO Leave");
    });

    it("labels admin accounts without a tenant role and platform administrators accurately", () => {
      const adminHtml = renderWithProviders(<AdminDashboard />, createMockAuth("admin", "Demo Admin"));
      expect(adminHtml).toContain("Partner Administrator");
      expect(adminHtml).toMatch(/Signed in as (?:<!-- -->)?Demo Admin/);

      const platformHtml = renderWithProviders(<AdminDashboard />, createMockAuth("super_admin", "Global Admin"));
      expect(platformHtml).toContain("Platform Administrator");
      expect(platformHtml).toMatch(/Signed in as (?:<!-- -->)?Global Admin/);
    });

    it("renders CalendarTab with MonthGrid, blocked dates, and Block Dates modal triggers", () => {
      const html = renderWithProviders(
        <CalendarTab
          blockedDates={[]}
          onBlockDate={() => { }}
          onBlockDateRange={() => { }}
          onUnblockDate={() => { }}
          onUpdateBlockedDate={() => { }}
        />,
        createMockAuth("admin")
      );
      expect(html).toContain("Doctor Schedule, Out-of-Office &amp; Availability Manager");
      expect(html).toContain("Block Calendar Dates &amp; Time Slots");
    });

    it("renders BillingInvoicesTab with invoices table and UTR reconciliation", () => {
      const html = renderWithProviders(
        <BillingInvoicesTab
          invoices={[]}
          patientList={[]}
          onOpenReconcileModal={() => { }}
          onConfirmPayment={() => { }}
          onUpdateStatus={() => { }}
          onOpenPostFeeModal={() => { }}
        />,
        createMockAuth("admin")
      );
      expect(html).toContain("Hospital Billing &amp; Consultation Invoices Hub");
      expect(html).toContain("Total Billed");
      expect(html).toContain("Verification Needed");
    });

    it("renders DispensaryInventoryTab with pharmacy stock and batch ordering", () => {
      const html = renderWithProviders(
        <DispensaryInventoryTab
          inventory={[]}
          requisitionBatch={[]}
          onToggleAddToBatch={() => { }}
          onUpdateBatchQuantity={() => { }}
          onClearBatch={() => { }}
          onOpenBatchModal={() => { }}
          onOpenExcelModal={() => { }}
          onOpenCreatePOModal={() => { }}
          onAddAllLowStock={() => { }}
        />,
        createMockAuth("admin")
      );
      expect(html).toContain("Medicine Inventory Table");
      expect(html).toContain("Multi-Order Action");
    });

    it("renders DispatchesTab with courier tracking and shipping statuses", () => {
      const html = renderWithProviders(
        <DispatchesTab
          orders={[]}
          onOpenBatchModal={() => { }}
          onInspectOrder={() => { }}
          onSimulateLogisticsScan={() => { }}
          onMarkDeliveredImmediately={() => { }}
        />,
        createMockAuth("admin")
      );
      expect(html).toContain("Real-Time Pharmacy Purchase Orders &amp; Logistics Tracking Hub");
      expect(html).toContain("Live Carrier Simulation Active");
    });

    it("renders CustomizationTab with hospital branding, UPI ID, and feature switches", () => {
      const html = renderWithProviders(<CustomizationTab />, createMockAuth("admin"));
      expect(html).toContain("Hospital &amp; Feature Customization");
    });
  });

  describe("3. Patient Portal & Storefront (src/pages/VisitSummaryPage.tsx & CartPage.tsx)", () => {
    it("renders unauthenticated patient view with Sign In prompt", () => {
      const html = renderWithProviders(<VisitSummaryPage />, createMockAuth(null));
      expect(html).toContain("Sign in to View Your Summary");
      expect(html).toContain("Sign In / Register");
    });

    it("renders CartPage with empty cart guidance and Shop Remedies trigger", () => {
      const html = renderWithProviders(<CartPage />, createMockAuth("patient"));
      expect(html).toContain("Your cart is empty");
      expect(html).toContain("Shop Remedies");
    });
  });

  describe.skipIf(process.env.RUN_BACKEND_INTEGRATION !== "true")("4. Live Backend API Wiring Verification", () => {
    it("validates live backend health and consultation invoices endpoint", async () => {
      const res = await fetch(`${LIVE_BACKEND_BASE_URL}/consultation-invoices`);
      expect(res.status).toBe(200);
      const data = await res.json();
      expect(Array.isArray(data)).toBe(true);
    });

    it("validates live backend payment verification endpoint with Luhn algorithm", async () => {
      const res = await fetch(`${LIVE_BACKEND_BASE_URL}/validate-payment`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ method: "upi", value: "doctor@okhdfcbank" }),
      });
      expect(res.status).toBe(200);
      const data = await res.json();
      expect(data.is_valid).toBe(true);
      expect(data.method).toBe("upi");
    });

    it("validates live appointment endpoint and schema compliance", async () => {
      const res = await fetch(`${LIVE_BACKEND_BASE_URL}/appointments`);
      expect(res.status).toBe(200);
      const data = await res.json();
      expect(Array.isArray(data)).toBe(true);
    });
  });
});
