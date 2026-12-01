// @vitest-environment jsdom
import React, { act } from "react";
import { createRoot } from "react-dom/client";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { InventoryItem } from "@core/types";

const requests = vi.hoisted(() => ({ getForHospital: vi.fn() }));
vi.mock("../domains/dispensary-pharmacy/api/dispensaryService", () => ({
  dispensaryService: { inventory: { getForHospital: requests.getForHospital } },
}));

import { usePartnerInventory } from "../domains/dispensary-pharmacy/hooks/usePartnerInventory";
import { DispensaryInventoryTab } from "../domains/dispensary-pharmacy/pages/DispensaryInventoryTab";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

const item: InventoryItem = {
  id: "medicine-a", name: "Synthetic medicine", potency: "30C", formulation: "Globules",
  priceINR: 10, category: "acute", stockQty: 4, reorderQty: 5, supplier: "Synthetic supplier",
  lastRestocked: "", expiryDate: "", batchNumber: "batch-a", isActive: true,
};

afterEach(() => requests.getForHospital.mockReset());

describe("partner inventory", () => {
  it("discards responses from the previous partner", async () => {
    let resolveA!: (items: InventoryItem[]) => void;
    let resolveB!: (items: InventoryItem[]) => void;
    requests.getForHospital.mockImplementation((hospitalId: string) => new Promise<InventoryItem[]>((resolve) => {
      if (hospitalId === "clinic-a") resolveA = resolve;
      else resolveB = resolve;
    }));
    const container = document.createElement("div");
    const root = createRoot(container);
    function Harness({ hospital }: { hospital: string }) {
      const state = usePartnerInventory(hospital, "staff-a", true);
      return <div>{state.status}: {state.items.map((entry) => entry.name).join(", ")}</div>;
    }
    try {
      await act(async () => root.render(<Harness hospital="clinic-a" />));
      const previousSignal = requests.getForHospital.mock.calls[0][1] as AbortSignal;
      await act(async () => root.render(<Harness hospital="clinic-b" />));
      expect(previousSignal.aborted).toBe(true);
      await act(async () => resolveA([item]));
      expect(container.textContent).not.toContain("Synthetic medicine");
      await act(async () => resolveB([{ ...item, name: "Other clinic medicine" }]));
      expect(container.textContent).toContain("ready: Other clinic medicine");
    } finally {
      act(() => root.unmount());
      container.remove();
    }
  });

  it("shows a backend failure instead of an empty successful list", async () => {
    requests.getForHospital.mockRejectedValue(new Error("Partner is not provisioned or accessible in the inventory database."));
    const container = document.createElement("div");
    const root = createRoot(container);
    function Harness() {
      const state = usePartnerInventory("clinic-a", "staff-a", true);
      return <div>{state.status === "error" ? state.message : state.status}</div>;
    }
    try {
      await act(async () => root.render(<Harness />));
      expect(container.textContent).toBe("Partner is not provisioned or accessible in the inventory database.");
    } finally {
      act(() => root.unmount());
      container.remove();
    }
  });

  it("clears inventory when access is disabled before reloading the same scope", async () => {
    requests.getForHospital.mockResolvedValueOnce([item]).mockImplementationOnce(() => new Promise(() => {}));
    const container = document.createElement("div");
    const root = createRoot(container);
    function Harness({ enabled }: { enabled: boolean }) {
      const state = usePartnerInventory("clinic-a", "staff-a", enabled);
      return <div>{state.status}: {state.items.map((entry) => entry.name).join(", ")}</div>;
    }
    try {
      await act(async () => root.render(<Harness enabled />));
      expect(container.textContent).toContain("Synthetic medicine");
      await act(async () => root.render(<Harness enabled={false} />));
      await act(async () => root.render(<Harness enabled />));
      expect(container.textContent).toBe("loading: ");
    } finally {
      act(() => root.unmount());
      container.remove();
    }
  });

  it("renders connected stock read-only without ordering or simulated writes", () => {
    const html = renderToStaticMarkup(<DispensaryInventoryTab
      inventory={[{ ...item, stockQty: 30, reorderQty: 40 }]} readOnly requisitionBatch={[]}
      onToggleAddToBatch={vi.fn()} onUpdateBatchQuantity={vi.fn()} onClearBatch={vi.fn()}
      onOpenBatchModal={vi.fn()} onOpenExcelModal={vi.fn()} onOpenCreatePOModal={vi.fn()}
      onAddAllLowStock={vi.fn()}
    />);
    expect(html).toContain("Synthetic medicine");
    expect(html).toContain("read-only");
    expect(html).toContain("Low Stock Alert");
    expect(html).not.toContain("Multi-Order Action");
    expect(html).not.toContain("Excel Sync");
    expect(html).not.toContain("Create Purchase Order");
  });
});
