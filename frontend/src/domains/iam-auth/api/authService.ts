import { apiFetch, USE } from "../../../core/api/client/httpClient";
import { STORAGE_KEYS, MOCK_TOKENS } from "../../../core/config";
import { tokenStorage } from "../../../core/security/tokenStorage";
import type { UserProfile } from "@core/types";

export interface AuthResponse {
  status: string;
  token?: string;
  challenge_token?: string;
  mfa_setup_token?: string;
  authenticator_secret?: string;
  authenticator_uri?: string;
  profile: UserProfile;
}

function persistAuthSession(token: string): void {
  tokenStorage.setToken(token);
}

export const authService = {
  login: async (email: string, pass: string, hospitalId?: string): Promise<AuthResponse> => {
    if (USE) {
      const res = await apiFetch<AuthResponse>("/auth/login", {
        method: "POST",
        body: JSON.stringify({
          email: email.trim().toLowerCase(),
          password: pass,
          hospital_id: hospitalId,
        }),
      });
      if (res.token) {
        persistAuthSession(res.token);
      }
      return res;
    }
    return { status: "success", token: MOCK_TOKENS.DEMO_JWT, profile: {} as UserProfile };
  },

  verifyMfa: async (challengeToken: string, code: string): Promise<AuthResponse> => {
    const res = await apiFetch<AuthResponse>("/auth/mfa/verify", {
      method: "POST",
      body: JSON.stringify({ code }),
      skipAuth: true,
      headers: { Authorization: `Bearer ${challengeToken}` },
    });
    if (res.token) {
      persistAuthSession(res.token);
    }
    return res;
  },

  register: async (userData: { name: string; first_name?: string; middle_name?: string; last_name?: string; email: string; password: string; role?: string; phone?: string; hospital_id?: string; countryCode?: string }): Promise<{ token: string; profile: UserProfile }> => {
    if (USE) {
      const res = await apiFetch<{ status: string; token: string; profile: UserProfile }>("/auth/register", {
        method: "POST",
        body: JSON.stringify(userData),
      });
      if (res.token) {
        persistAuthSession(res.token);
      }
      return res;
    }
    return { token: MOCK_TOKENS.DEMO_JWT, profile: userData as unknown as UserProfile };
  },

  sendOtp: async (email: string): Promise<{ success: boolean }> => {
    if (USE) return apiFetch("/auth/send-otp", { method: "POST", body: JSON.stringify({ email }) });
    return { success: true };
  },

  invite: async (data: {
    name: string;
    email: string;
    role?: string;
    hospital_id?: string;
    role_id?: string;
    phone?: string;
    custom_message?: string;
    send_email?: boolean;
    send_sms?: boolean;
  }): Promise<{ status: string; invite_url: string | null; message?: string; delivery?: unknown }> => {
    return apiFetch("/auth/invite", {
      method: "POST",
      body: JSON.stringify(data),
    });
  },

  acceptInvite: async (token: string, password: string): Promise<AuthResponse> => {
    const res = await apiFetch<AuthResponse>("/auth/accept-invite", {
      method: "POST",
      body: JSON.stringify({ token, password }),
    });
    if (res.token) {
      persistAuthSession(res.token);
    }
    return res;
  },

  google: async (payload: { email: string; name?: string; portal_intent?: string; hospital_id?: string; id_token?: string }): Promise<{ token: string; profile: UserProfile }> => {
    if (USE) {
      const res = await apiFetch<{ status: string; token: string; profile: UserProfile }>("/auth/google", {
        method: "POST",
        body: JSON.stringify(payload),
      });
      if (res.token) {
        persistAuthSession(res.token);
      }
      return res;
    }
    return {
      token: MOCK_TOKENS.DEMO_JWT,
      profile: {
        id: `usr-g-${Date.now().toString(36)}`,
        name: payload.name || "Google Patient",
        email: payload.email,
        initials: (payload.name || "GP").slice(0, 2).toUpperCase(),
        role: payload.email.includes("admin") ? "admin" : "patient",
        phone: "+91 98450 12345",
      },
    };
  },

  acceptInviteWithGoogle: async (payload: { token: string; email: string; name?: string }): Promise<{ token: string; profile: UserProfile }> => {
    if (USE) {
      const res = await apiFetch<{ status: string; token: string; profile: UserProfile }>("/auth/accept-invite-google", {
        method: "POST",
        body: JSON.stringify(payload),
      });
      if (res.token) {
        persistAuthSession(res.token);
      }
      return res;
    }
    return {
      token: MOCK_TOKENS.DEMO_JWT,
      profile: {
        id: `usr-g-${Date.now().toString(36)}`,
        name: payload.name || "Google Patient",
        email: payload.email,
        initials: (payload.name || "GP").slice(0, 2).toUpperCase(),
        role: "patient",
        phone: "+91 98450 12345",
      },
    };
  },

  verifyOtp: async (email: string, otp: string): Promise<{ valid: boolean }> => {
    if (USE) return apiFetch("/auth/verify-otp", { method: "POST", body: JSON.stringify({ email, otp }) });
    return { valid: otp === "123456" }; // mock: any 6-digit code works in demo
  },

  getSession: async (signal?: AbortSignal): Promise<UserProfile> => {
    const res = await apiFetch<{ profile: UserProfile }>("/auth/session", { signal, retries: 0 });
    const profile = res?.profile;
    if (
      !profile || typeof profile.id !== "string" || !profile.id ||
      typeof profile.name !== "string" || typeof profile.email !== "string" ||
      typeof profile.initials !== "string" ||
      !["patient", "admin", "staff", "super_admin"].includes(profile.role)
    ) {
      throw new Error("The server returned an invalid session identity.");
    }
    return profile;
  },

  refresh: async (): Promise<{ token: string } | null> => {
    if (USE) {
      const res = await apiFetch<{ status: string; token: string }>("/auth/refresh", {
        method: "POST",
      });
      if (res.token) {
        tokenStorage.setToken(res.token);
      }
      return res;
    }
    return null;
  },

  logout: async (): Promise<void> => {
    const revocation = USE && tokenStorage.getToken()
      ? apiFetch("/auth/logout", { method: "POST" })
      : null;
    tokenStorage.clearToken();
    if (typeof localStorage !== "undefined") {
      try {
        localStorage.removeItem(STORAGE_KEYS.AUTH_PROFILE);
      } catch {}
    }
    if (revocation) await revocation;
  },
};

export default authService;
