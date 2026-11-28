import { apiFetch } from "../../../core/api/client/httpClient";

export interface TenantRole {
  id: string;
  role_key: string;
  name: string;
  permissions: string[];
  is_system: boolean;
}

export interface TenantMember {
  id: string;
  user_id: string;
  hospital_id: string;
  role_id: string;
  status: "active" | "suspended";
  created_at: string;
  clinic_users?: { email: string; name: string; phone?: string | null };
  tenant_roles?: { role_key: string; name: string; permissions: string[] };
}

export interface TenantInvitation {
  id: string;
  email: string;
  name: string;
  phone?: string | null;
  role_id: string;
  created_at: string;
  expires_at: string;
  accepted_at?: string | null;
  revoked_at?: string | null;
  tenant_roles?: { role_key: string; name: string };
}

export const tenantTeamService = {
  permissions: async (): Promise<string[]> => {
    const result = await apiFetch<{ permissions: string[] }>("/team/permissions");
    return result.permissions;
  },

  roles: async (hospitalId: string): Promise<TenantRole[]> => {
    const result = await apiFetch<{ roles: TenantRole[] }>(
      `/team/roles?hospital_id=${encodeURIComponent(hospitalId)}`,
    );
    return result.roles;
  },

  createRole: async (
    hospitalId: string,
    payload: { name: string; permissions: string[] },
  ): Promise<TenantRole> => {
    const result = await apiFetch<{ role: TenantRole }>(
      `/team/roles?hospital_id=${encodeURIComponent(hospitalId)}`,
      { method: "POST", body: JSON.stringify(payload) },
    );
    return result.role;
  },

  members: async (hospitalId: string): Promise<TenantMember[]> => {
    const result = await apiFetch<{ members: TenantMember[] }>(
      `/team/members?hospital_id=${encodeURIComponent(hospitalId)}`,
    );
    return result.members;
  },

  invitations: async (hospitalId: string): Promise<TenantInvitation[]> => {
    const result = await apiFetch<{ invitations: TenantInvitation[] }>(
      `/team/invitations?hospital_id=${encodeURIComponent(hospitalId)}`,
    );
    return result.invitations;
  },

  resendInvitation: async (hospitalId: string, invitationId: string): Promise<{ message: string }> => {
    return apiFetch<{ message: string }>(`/team/invitations/${encodeURIComponent(invitationId)}/resend?hospital_id=${encodeURIComponent(hospitalId)}`, {
      method: "POST",
    });
  },
};

export default tenantTeamService;
