import React from "react";
import { useAuth, useClinical, useNavigation } from "../store";
import { USE_MOCK_DATA } from "../../core/config";
import { useTenant } from "../../core/tenancy/branding/ThemeProvider";
import { usePartnerInventory } from "../../domains/dispensary-pharmacy/hooks/usePartnerInventory";

export const StaffWorkspace: React.FC = () => {
  const { authUser } = useAuth();
  const { inventory } = useClinical();
  const { adminTab, setAdminTab } = useNavigation();
  const { tenant } = useTenant();
  const assignedId = authUser?.hospital_id?.trim();
  const canReadInventory = authUser?.role === "staff" &&
    authUser.permissions?.includes("inventory.read") === true;
  const assignedPartner = Boolean(assignedId && assignedId.toLowerCase() === tenant.id.toLowerCase());
  const allowedTab = adminTab === "dashboard" || adminTab === "inventory";
  const canLoad = canReadInventory && assignedPartner && allowedTab;
  const partnerInventory = usePartnerInventory(assignedId || "", authUser?.id || "", !USE_MOCK_DATA && canLoad);
  const items = USE_MOCK_DATA ? inventory : partnerInventory.items;

  return (
    <section className="space-y-5">
      <header className="rounded-3xl bg-emerald-950 p-6 text-white">
        <h1 className="text-xl font-black">{tenant.name} Staff Workspace</h1>
        <p className="mt-1 text-sm text-emerald-200">
          Signed in as {authUser?.name} · {authUser?.tenant_role?.replaceAll("_", " ") || "staff"}
        </p>
      </header>
      {!assignedPartner ? (
        <p role="alert">Your assigned partner is unavailable or does not match the active partner. Contact your administrator.</p>
      ) : !allowedTab ? (
        <div role="alert">
          <p>This dashboard section is not available in the staff workspace.</p>
          <button type="button" className="mt-2 underline" onClick={() => setAdminTab("inventory")}>Open staff workspace</button>
        </div>
      ) : !canReadInventory ? (
        <p role="alert">No staff workspace is available for your current permissions. Contact your administrator.</p>
      ) : (
        <div className="rounded-3xl border border-stone-200 bg-white p-5">
          <h2 id="staff-inventory-heading" className="text-lg font-bold">Partner inventory</h2>
          <p className="mt-1 text-sm text-stone-600">Read-only. Stock updates and ordering are not available here.</p>
          {USE_MOCK_DATA && <p className="mt-1 text-sm text-stone-600">Demo data is synthetic and is not tenant-isolated.</p>}
          {!USE_MOCK_DATA && partnerInventory.status === "loading" && <p role="status" className="mt-4">Loading inventory…</p>}
          {!USE_MOCK_DATA && partnerInventory.status === "error" && <p role="alert" className="mt-4">Could not load inventory: {partnerInventory.message}</p>}
          {(USE_MOCK_DATA || partnerInventory.status === "ready") && (
            items.length === 0 ? <p className="mt-4">No inventory items.</p> : (
              <>
                <ul className="mt-4 space-y-3 sm:hidden" aria-labelledby="staff-inventory-heading">
                  {items.map((item) => (
                    <li key={item.id} className="rounded-xl border border-stone-200 p-3">
                      <p className="break-words font-bold text-stone-900">{item.name}</p>
                      <dl className="mt-2 grid grid-cols-3 gap-3 text-sm">
                        <div className="min-w-0"><dt className="text-xs text-stone-500">Potency</dt><dd className="break-words font-medium">{item.potency}</dd></div>
                        <div className="min-w-0"><dt className="text-xs text-stone-500">Stock</dt><dd className="break-words font-medium tabular-nums">{item.stockQty}</dd></div>
                        <div className="min-w-0"><dt className="text-xs text-stone-500">Reorder level</dt><dd className="break-words font-medium tabular-nums">{item.reorderQty}</dd></div>
                      </dl>
                    </li>
                  ))}
                </ul>
                <div className="mt-4 hidden overflow-x-auto rounded-xl border border-stone-200 sm:block">
                  <table className="w-full min-w-[32rem] table-fixed border-collapse text-left text-sm" aria-labelledby="staff-inventory-heading">
                    <colgroup><col className="w-2/5" /><col className="w-1/5" /><col className="w-1/5" /><col className="w-1/5" /></colgroup>
                    <thead className="bg-stone-50 text-xs font-bold text-stone-600">
                      <tr>
                        <th scope="col" className="px-4 py-3">Medicine</th>
                        <th scope="col" className="px-4 py-3">Potency</th>
                        <th scope="col" className="px-4 py-3">Stock</th>
                        <th scope="col" className="px-4 py-3">Reorder level</th>
                      </tr>
                    </thead>
                    <tbody>{items.map((item) => (
                      <tr key={item.id} className="border-t border-stone-100">
                        <th scope="row" className="break-words px-4 py-3 font-semibold text-stone-900">{item.name}</th>
                        <td className="break-words px-4 py-3">{item.potency}</td>
                        <td className="break-words px-4 py-3 tabular-nums">{item.stockQty}</td>
                        <td className="break-words px-4 py-3 tabular-nums">{item.reorderQty}</td>
                      </tr>
                    ))}</tbody>
                  </table>
                </div>
              </>
            )
          )}
        </div>
      )}
    </section>
  );
};

export default StaffWorkspace;
