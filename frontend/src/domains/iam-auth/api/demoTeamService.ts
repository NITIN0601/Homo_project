import { STORAGE_KEYS, USE_MOCK_DATA } from "../../../core/config";
import { getHospitalTenantById } from "../../../core/config/tenants";
import type { UserProfile } from "@core/types";
import type { TenantInvitation, TenantMember, TenantRole } from "./tenantTeamService";

const PERMISSIONS = [
  "team.read", "team.manage", "roles.manage", "doctors.read", "doctors.manage",
  "patients.read", "patients.demographics.manage", "clinical.records.read", "clinical.records.manage",
  "appointments.read", "appointments.manage", "billing.read", "billing.manage", "billing.currency.override",
  "inventory.read", "inventory.manage", "orders.read", "orders.manage",
];

const DEFAULT_ROLES = [
  { role_key: "tenant_admin", name: "Tenant Admin", permissions: PERMISSIONS },
  { role_key: "doctor", name: "Doctor", permissions: ["appointments.manage", "appointments.read", "clinical.records.manage", "clinical.records.read", "doctors.read", "patients.read"] },
  { role_key: "clinical_staff", name: "Clinical Staff", permissions: ["appointments.read", "clinical.records.read", "doctors.read", "patients.read"] },
  { role_key: "receptionist", name: "Receptionist", permissions: ["appointments.manage", "appointments.read", "doctors.read", "patients.demographics.manage", "patients.read"] },
  { role_key: "billing_staff", name: "Billing Staff", permissions: ["billing.manage", "billing.read"] },
  { role_key: "pharmacy_staff", name: "Pharmacy Staff", permissions: ["inventory.manage", "inventory.read", "orders.manage", "orders.read"] },
] as const;

interface DemoTeamData {
  roles: TenantRole[];
  invitations: TenantInvitation[];
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isRole(value: unknown): value is TenantRole {
  return isRecord(value) && typeof value.id === "string" && typeof value.role_key === "string" &&
    typeof value.name === "string" && typeof value.is_system === "boolean" &&
    Array.isArray(value.permissions) && value.permissions.every((permission: unknown) => typeof permission === "string");
}

function isInvitation(value: unknown): value is TenantInvitation {
  return isRecord(value) && typeof value.id === "string" && typeof value.email === "string" &&
    typeof value.name === "string" && typeof value.role_id === "string" &&
    typeof value.created_at === "string" && typeof value.expires_at === "string" &&
    Number.isFinite(Date.parse(value.expires_at)) &&
    (value.phone == null || typeof value.phone === "string") &&
    (value.accepted_at == null || typeof value.accepted_at === "string") &&
    (value.revoked_at == null || typeof value.revoked_at === "string") &&
    (value.tenant_roles === undefined || (isRecord(value.tenant_roles) &&
      typeof value.tenant_roles.role_key === "string" && typeof value.tenant_roles.name === "string"));
}

function storageKey(hospitalId: string): string {
  if (!USE_MOCK_DATA) throw new Error("Demo team management is unavailable in connected mode.");
  if (!hospitalId || getHospitalTenantById(hospitalId).id !== hospitalId) {
    throw new Error("Select a registered demo partner to manage its team.");
  }
  return `${STORAGE_KEYS.DEMO_TEAM}:${encodeURIComponent(hospitalId)}`;
}

function readData(hospitalId: string): DemoTeamData {
  const raw = localStorage.getItem(storageKey(hospitalId));
  if (!raw) {
    return {
      roles: DEFAULT_ROLES.map((role) => ({
        ...role,
        id: `demo-${hospitalId}-${role.role_key}`,
        permissions: [...role.permissions],
        is_system: true,
      })),
      invitations: [],
    };
  }
  let value: unknown;
  try {
    value = JSON.parse(raw);
  } catch (error) {
    if (error instanceof SyntaxError) throw new Error("Demo team data is invalid in this browser.");
    throw error;
  }
  if (!isRecord(value) || !Array.isArray(value.roles) || !value.roles.every(isRole) ||
      !Array.isArray(value.invitations) || !value.invitations.every(isInvitation)) {
    throw new Error("Demo team data is invalid in this browser.");
  }
  return { roles: value.roles, invitations: value.invitations };
}

function saveData(hospitalId: string, data: DemoTeamData): void {
  localStorage.setItem(storageKey(hospitalId), JSON.stringify(data));
}

export const demoTeamService = {
  async permissions(): Promise<string[]> {
    if (!USE_MOCK_DATA) throw new Error("Demo team management is unavailable in connected mode.");
    return [...PERMISSIONS];
  },

  async roles(hospitalId: string): Promise<TenantRole[]> {
    return readData(hospitalId).roles;
  },

  async members(hospitalId: string, user: UserProfile | null): Promise<TenantMember[]> {
    const data = readData(hospitalId);
    if (!user || user.hospital_id !== hospitalId || user.role !== "admin") return [];
    const role = data.roles.find((item) => item.role_key === "tenant_admin");
    if (!role) throw new Error("Demo administrator role is missing.");
    return [{
      id: `demo-member-${user.id}`, user_id: user.id, hospital_id: hospitalId, role_id: role.id,
      status: "active", created_at: "", clinic_users: { name: user.name, email: user.email, phone: user.phone },
      tenant_roles: { role_key: role.role_key, name: role.name, permissions: role.permissions },
    }];
  },

  async invitations(hospitalId: string): Promise<TenantInvitation[]> {
    const data = readData(hospitalId);
    return data.invitations.map((invitation) => {
      const role = data.roles.find((item) => item.id === invitation.role_id);
      if (!role) throw new Error("A demo invitation refers to a missing role.");
      return { ...invitation, tenant_roles: { role_key: role.role_key, name: role.name } };
    });
  },

  async createRole(hospitalId: string, payload: { name: string; permissions: string[] }): Promise<TenantRole> {
    const data = readData(hospitalId);
    const name = payload.name.trim();
    const roleKey = name.toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^_+|_+$/g, "");
    if (name.length < 2 || name.length > 80 || !roleKey) throw new Error("Enter a role name of 2 to 80 characters.");
    if (data.roles.some((role) => role.role_key === roleKey)) throw new Error("A role with that name already exists.");
    if (!payload.permissions.length || new Set(payload.permissions).size !== payload.permissions.length ||
        payload.permissions.some((permission) => !PERMISSIONS.includes(permission))) {
      throw new Error("Choose at least one supported permission.");
    }
    const role: TenantRole = {
      id: `demo-${crypto.randomUUID()}`, role_key: roleKey, name,
      permissions: [...payload.permissions].sort(), is_system: false,
    };
    saveData(hospitalId, { ...data, roles: [...data.roles, role] });
    return role;
  },

  async invite(hospitalId: string, payload: { name: string; email: string; phone?: string; roleId: string }): Promise<void> {
    const data = readData(hospitalId);
    const name = payload.name.trim();
    const email = payload.email.trim().toLowerCase();
    if (name.length < 2 || !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) throw new Error("Enter a valid demo name and email.");
    if (!data.roles.some((role) => role.id === payload.roleId)) throw new Error("Choose a role from this demo partner.");
    if (data.invitations.some((invitation) => invitation.email === email && !invitation.revoked_at &&
        !invitation.accepted_at && Date.parse(invitation.expires_at) > Date.now())) {
      throw new Error("A demo invitation for this email is already pending.");
    }
    const created = new Date();
    const invitation: TenantInvitation = {
      id: `demo-${crypto.randomUUID()}`, name, email, phone: payload.phone?.trim() || null,
      role_id: payload.roleId, created_at: created.toISOString(),
      expires_at: new Date(created.getTime() + 7 * 24 * 60 * 60 * 1000).toISOString(),
    };
    saveData(hospitalId, { ...data, invitations: [...data.invitations, invitation] });
  },

  async resendInvitation(hospitalId: string, invitationId: string): Promise<{ message: string }> {
    const data = readData(hospitalId);
    const invitation = data.invitations.find((item) => item.id === invitationId);
    if (!invitation || invitation.accepted_at || invitation.revoked_at || Date.parse(invitation.expires_at) <= Date.now()) {
      throw new Error("Active demo invitation not found.");
    }
    invitation.expires_at = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000).toISOString();
    saveData(hospitalId, data);
    return { message: "Demo invitation refreshed in this browser. No email was sent." };
  },
};
