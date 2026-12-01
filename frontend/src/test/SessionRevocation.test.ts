// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const api = vi.hoisted(() => ({ fetch: vi.fn() }));
vi.mock("../core/api/client/httpClient", () => ({ USE: true, apiFetch: api.fetch }));

import { STORAGE_KEYS } from "../core/config";
import { tokenStorage } from "../core/security/tokenStorage";
import { authService } from "../domains/iam-auth/api/authService";

beforeEach(() => {
  localStorage.clear();
  sessionStorage.clear();
  tokenStorage.clearToken();
  api.fetch.mockReset();
});

afterEach(() => tokenStorage.clearToken());

describe("session revocation", () => {
  it("keeps authenticated profiles out of persistent browser storage", async () => {
    const profile = {
      id: "patient", name: "Synthetic Patient", initials: "SP", email: "patient@example.test", role: "patient",
      savedUpiId: "private-payment-value",
    };
    api.fetch.mockResolvedValue({ status: "success", token: "test-token", profile });
    await authService.login(profile.email, "password");
    expect(tokenStorage.getToken()).toBe("test-token");
    expect(localStorage.getItem(STORAGE_KEYS.AUTH_PROFILE)).toBeNull();
  });

  it("rejects malformed session responses instead of restoring a role", async () => {
    api.fetch.mockResolvedValue({ profile: { id: "patient", role: "super_admin" } });
    await expect(authService.getSession()).rejects.toThrow("invalid session identity");
  });

  it("requests server revocation and clears local credentials immediately", async () => {
    api.fetch.mockResolvedValue({ status: "success" });
    tokenStorage.setToken("test-token");
    expect(localStorage.getItem(STORAGE_KEYS.AUTH_TOKEN)).toBeNull();
    localStorage.setItem(STORAGE_KEYS.AUTH_PROFILE, "{}");

    const result = authService.logout();
    expect(api.fetch).toHaveBeenCalledWith("/auth/logout", { method: "POST" });
    expect(tokenStorage.getToken()).toBeNull();
    expect(localStorage.getItem(STORAGE_KEYS.AUTH_PROFILE)).toBeNull();
    await result;
  });

  it("clears local credentials and reports a failed revocation", async () => {
    api.fetch.mockRejectedValue(new Error("network unavailable"));
    tokenStorage.setToken("test-token");
    const result = authService.logout();
    expect(tokenStorage.getToken()).toBeNull();
    await expect(result).rejects.toThrow("network unavailable");
  });
});
