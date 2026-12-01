import React, { useEffect, useState } from "react";
import { useAuth } from "./store";
import { useTenant } from "../core/tenancy/branding/ThemeProvider";
import { registerHospitalTenant } from "../core/config/tenants";
import { USE_MOCK_DATA } from "../core/config";
import { api } from "@app/api/apiServiceFacade";

type Resolution = { key: string; error?: string };

export const AssignedPartnerGate: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const { authUser, logout } = useAuth();
  const { tenant, setTenantId } = useTenant();
  const [resolution, setResolution] = useState<Resolution | null>(null);
  const user = !USE_MOCK_DATA && (authUser?.role === "admin" || authUser?.role === "patient" || authUser?.role === "staff")
    ? authUser
    : null;
  const assignedId = user?.hospital_id?.trim().toLowerCase() || "";
  const key = user ? `${user.id}:${user.role}:${assignedId}` : "";
  const portalLabel = user?.role === "patient" ? "patient portal" : "admin dashboard";

  useEffect(() => {
    if (!key || !assignedId) return;
    let active = true;
    api.platform.getHospital(assignedId).then((partner) => {
      if (!active) return;
      if (partner.id?.toLowerCase() !== assignedId || !partner.branding || !partner.features || !partner.contact) {
        throw new Error("Your assigned partner configuration is incomplete or invalid.");
      }
      if (partner.isActive === false) {
        throw new Error("Your assigned partner is inactive. Contact the platform controller.");
      }
      registerHospitalTenant(partner);
      setTenantId(assignedId);
      setResolution({ key });
    }).catch((error: unknown) => {
      if (active) {
        setResolution({ key, error: error instanceof Error ? error.message : "Could not load your assigned partner." });
      }
    });
    return () => { active = false; };
  }, [assignedId, key, setTenantId]);

  if (!user) return <>{children}</>;
  const error = !assignedId
    ? "Your account has no assigned partner. Contact the platform controller."
    : resolution?.key === key ? resolution.error : undefined;
  if (error) {
    return (
      <div role="alert">
        <p>Cannot open the {portalLabel}: {error}</p>
        <button type="button" onClick={logout}>Sign out</button>
      </div>
    );
  }
  if (resolution?.key !== key) return <p role="status">Loading your assigned partner...</p>;
  if (tenant.id.toLowerCase() !== assignedId) {
    return (
      <div role="alert">
        <p>The active partner does not match your account assignment. Sign out and sign in again.</p>
        <button type="button" onClick={logout}>Sign out</button>
      </div>
    );
  }
  return <>{children}</>;
};
