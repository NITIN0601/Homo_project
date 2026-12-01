// @vitest-environment jsdom
import React, { act, useReducer } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { UserProfile } from "../core/types";
import type { SessionSyncMessage } from "../core/security/sessionSync";

const mocks = vi.hoisted(() => ({
  getSession: vi.fn(),
  logout: vi.fn(),
  onRevocationFailure: vi.fn(),
  listener: null as ((message: SessionSyncMessage) => void) | null,
}));

vi.mock("../core/config", async (original) => ({
  ...await original<typeof import("../core/config")>(),
  USE_MOCK_DATA: false,
}));
vi.mock("@app/api/apiServiceFacade", () => ({
  api: {
    auth: { getSession: mocks.getSession, logout: mocks.logout },
    geo: { detect: vi.fn().mockResolvedValue(null) },
  },
}));
vi.mock("../core/security/sessionSync", () => ({
  broadcastSessionEvent: vi.fn(),
  subscribeToSessionEvents: (listener: (message: SessionSyncMessage) => void) => {
    mocks.listener = listener;
    return () => { mocks.listener = null; };
  },
}));

import { getInitialAuthUser, INITIAL_STATE } from "../app/store/appInitialState";
import { appReducer } from "../app/store/appReducer";
import { useAppSessionSync } from "../app/store/useAppLifecycle";
import { STORAGE_KEYS } from "../core/config";
import { ApiError } from "../core/api/client/httpClient";
import { tokenStorage } from "../core/security/tokenStorage";
import { AppProvider, useAuth } from "../app/store/AppContext";
import { ThemeProvider } from "../core/tenancy/branding/ThemeProvider";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

const patient: UserProfile = {
  id: "patient-a", name: "Synthetic Patient", initials: "SP",
  email: "patient@example.test", role: "patient", hospital_id: "clinic-a",
};

function Harness() {
  const [state, dispatch] = useReducer(appReducer, {
    ...INITIAL_STATE,
    authUser: getInitialAuthUser(),
  });
  const restoringSession = useAppSessionSync(dispatch, mocks.onRevocationFailure);
  return <span>{restoringSession ? "verifying" : state.authUser?.role ?? "guest"}</span>;
}

describe("server-verified session restoration", () => {
  let container: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    localStorage.clear();
    sessionStorage.clear();
    tokenStorage.clearToken();
    mocks.getSession.mockReset();
    mocks.logout.mockReset();
    mocks.onRevocationFailure.mockReset();
    mocks.listener = null;
    container = document.createElement("div");
    root = createRoot(container);
  });

  afterEach(() => {
    act(() => root.unmount());
    tokenStorage.clearToken();
    container.remove();
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it("ignores forged local profiles and cross-tab login events without a token", async () => {
    localStorage.setItem(STORAGE_KEYS.AUTH_PROFILE, JSON.stringify({ ...patient, role: "super_admin" }));
    await act(async () => root.render(<Harness />));
    expect(container.textContent).toBe("guest");
    await act(async () => mocks.listener?.({ type: "AUTH_LOGIN", role: "super_admin", sourceTabId: "other" }));
    expect(container.textContent).toBe("guest");
    expect(mocks.getSession).not.toHaveBeenCalled();
  });

  it("waits for the server and uses its role rather than the stored role", async () => {
    localStorage.setItem(STORAGE_KEYS.AUTH_PROFILE, JSON.stringify({ ...patient, role: "super_admin" }));
    tokenStorage.setToken("patient-token");
    let resolve!: (profile: UserProfile) => void;
    mocks.getSession.mockReturnValue(new Promise<UserProfile>((done) => { resolve = done; }));
    await act(async () => root.render(<Harness />));
    expect(container.textContent).toBe("verifying");
    await act(async () => resolve(patient));
    expect(container.textContent).toBe("patient");
    expect(localStorage.getItem(STORAGE_KEYS.AUTH_PROFILE)).toBeNull();
  });

  it("does not restore a session after its token has been cleared", async () => {
    tokenStorage.setToken("old-token");
    let resolve!: (profile: UserProfile) => void;
    mocks.getSession.mockReturnValue(new Promise<UserProfile>((done) => { resolve = done; }));
    await act(async () => root.render(<Harness />));
    tokenStorage.clearToken();
    await act(async () => resolve({ ...patient, role: "super_admin" }));
    expect(container.textContent).toBe("guest");
  });

  it("fails closed when session verification cannot reach the server", async () => {
    tokenStorage.setToken("patient-token");
    mocks.getSession.mockRejectedValue(new Error("network unavailable"));
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    await act(async () => root.render(<Harness />));
    expect(container.textContent).toBe("guest");
    expect(error).toHaveBeenCalled();
  });

  it("clears an invalid token and stays signed out", async () => {
    tokenStorage.setToken("expired-token");
    mocks.getSession.mockRejectedValue(new ApiError("Expired session", 401, "request"));
    await act(async () => root.render(<Harness />));
    expect(container.textContent).toBe("guest");
    expect(tokenStorage.getToken()).toBeNull();
  });

  it("reports a failed revocation from another tab", async () => {
    mocks.logout.mockRejectedValue(new Error("network unavailable"));
    await act(async () => root.render(<Harness />));
    await act(async () => mocks.listener?.({ type: "AUTH_LOGOUT", sourceTabId: "other" }));
    expect(container.textContent).toBe("guest");
    expect(mocks.onRevocationFailure).toHaveBeenCalledOnce();
  });

  it("warns when local sign-out cannot revoke the server session", async () => {
    mocks.logout.mockRejectedValue(new Error("network unavailable"));
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    function LogoutButton() {
      const { logout } = useAuth();
      return <button onClick={logout}>Sign out</button>;
    }
    await act(async () => root.render(
      <ThemeProvider initialTenantId="default">
        <AppProvider><LogoutButton /></AppProvider>
      </ThemeProvider>,
    ));
    await act(async () => container.querySelector("button")!.click());
    expect(container.querySelector('[role="alert"]')?.textContent).toContain("server session may still be active");
    expect(error).toHaveBeenCalled();
    await act(async () => container.querySelector<HTMLButtonElement>('[role="alert"] button')!.click());
    expect(container.querySelector('[role="alert"]')).toBeNull();
  });

  it("stops waiting when session verification times out", async () => {
    vi.useFakeTimers();
    tokenStorage.setToken("patient-token");
    mocks.getSession.mockImplementation((signal: AbortSignal) => new Promise((_resolve, reject) => {
      signal.addEventListener("abort", () => reject(new DOMException("Timed out", "AbortError")));
    }));
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    await act(async () => root.render(<Harness />));
    expect(container.textContent).toBe("verifying");
    await act(async () => vi.advanceTimersByTime(10000));
    expect(container.textContent).toBe("guest");
    expect(error).toHaveBeenCalled();
  });

  it("preserves deep links while restoring verified admins", () => {
    const admin = { ...patient, role: "admin" as const };
    const home = appReducer({ ...INITIAL_STATE, activePage: "home" }, { type: "RESTORE_SESSION", payload: admin });
    const deepLink = appReducer({ ...INITIAL_STATE, activePage: "appointments" }, { type: "RESTORE_SESSION", payload: admin });
    expect(home.activePage).toBe("admin-dashboard");
    expect(deepLink.activePage).toBe("appointments");
  });
});
