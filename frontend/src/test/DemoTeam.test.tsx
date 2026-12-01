// @vitest-environment jsdom
import React, { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

const fixtures = vi.hoisted(() => ({
  mockMode: true,
  user: { id: "demo-admin", name: "Demo Admin", email: "demo@example.test", initials: "DA", role: "admin" as const, hospital_id: "agastya" },
  team: {
    roles: vi.fn(), members: vi.fn(), invitations: vi.fn(), permissions: vi.fn(),
    createRole: vi.fn(), resendInvitation: vi.fn(),
  },
  invite: vi.fn(),
}));

vi.mock("../core/config", async (original) => ({
  ...await original<typeof import("../core/config")>(),
  get USE_MOCK_DATA() { return fixtures.mockMode; },
}));
vi.mock("@app/store", () => ({ useAuth: () => ({ authUser: fixtures.user }) }));
vi.mock("@app/api/apiServiceFacade", () => ({
  api: { team: fixtures.team, auth: { invite: fixtures.invite } },
}));

import { TeamManagementTab } from "../app/admin/TeamManagementTab";
import { demoTeamService } from "../domains/iam-auth/api/demoTeamService";
import { STORAGE_KEYS } from "../core/config";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

beforeEach(() => {
  fixtures.mockMode = true;
  localStorage.clear();
  vi.clearAllMocks();
});
afterEach(() => { localStorage.clear(); vi.restoreAllMocks(); });

it("simulates roles and invitations without network requests and retains them by partner", async () => {
  const fetch = vi.spyOn(globalThis, "fetch");
  const container = document.createElement("div");
  document.body.appendChild(container);
  const root = createRoot(container);
  const fill = async (input: HTMLInputElement, value: string) => {
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, value);
      input.dispatchEvent(new Event("input", { bubbles: true }));
    });
  };
  try {
    await act(async () => root.render(<TeamManagementTab hospitalId="agastya" />));
    expect(container.textContent).toContain("No email, real account, access rights, or tenant isolation is created.");
    expect(container.textContent).toContain("Demo Admin");
    const forms = container.querySelectorAll("form");
    await fill(forms[1].querySelector("input")!, "Demo Coordinator");
    await act(async () => forms[1].querySelector<HTMLInputElement>('input[type="checkbox"]')!.click());
    await act(async () => forms[1].dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })));
    expect(container.textContent).toContain("Demo role saved in this browser.");
    expect(container.textContent).toContain("Demo Coordinator");

    const inputs = forms[0].querySelectorAll("input");
    await fill(inputs[0], "Example User");
    await fill(inputs[1], "person@example.test");
    await act(async () => forms[0].dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })));
    expect(container.textContent).toContain("No email was sent and no account was created.");
    expect(container.textContent).toContain("person@example.test");
    const resend = [...container.querySelectorAll("button")].find((button) => button.textContent === "Refresh demo invitation")!;
    await act(async () => resend.click());
    expect(container.textContent).toContain("No email was sent.");

    await act(async () => root.render(<TeamManagementTab hospitalId="apollo" />));
    expect(container.textContent).not.toContain("Demo Coordinator");
    expect(container.textContent).not.toContain("person@example.test");
    await act(async () => root.render(<TeamManagementTab hospitalId="agastya" />));
    expect(container.textContent).toContain("Demo Coordinator");
    expect(container.textContent).toContain("person@example.test");
    expect(fetch).not.toHaveBeenCalled();
    expect(fixtures.invite).not.toHaveBeenCalled();
    expect(fixtures.team.roles).not.toHaveBeenCalled();
  } finally {
    act(() => root.unmount());
    container.remove();
  }
});

it("reports invalid demo storage and refuses cross-partner roles", async () => {
  const role = (await demoTeamService.roles("agastya"))[0];
  await expect(demoTeamService.invite("apollo", {
    name: "Example User", email: "person@example.test", roleId: role.id,
  })).rejects.toThrow("Choose a role from this demo partner.");
  localStorage.setItem(`${STORAGE_KEYS.DEMO_TEAM}:agastya`, "{");
  await expect(demoTeamService.roles("agastya")).rejects.toThrow("Demo team data is invalid");
});

it("uses the connected backend without falling back to demo data and allows retry", async () => {
  fixtures.mockMode = false;
  fixtures.team.roles.mockRejectedValueOnce(new Error("Failed to fetch")).mockResolvedValue([]);
  fixtures.team.members.mockResolvedValue([]);
  fixtures.team.invitations.mockResolvedValue([]);
  fixtures.team.permissions.mockResolvedValue([]);
  const container = document.createElement("div");
  const root = createRoot(container);
  try {
    await act(async () => root.render(<TeamManagementTab hospitalId="agastya" />));
    expect(container.querySelector('[role="alert"]')?.textContent).toContain("Could not load partner team data. Failed to fetch");
    expect(container.querySelectorAll("form")).toHaveLength(0);
    await act(async () => container.querySelector<HTMLButtonElement>("button")!.click());
    expect(container.textContent).toContain("Send email invitation");
    expect(fixtures.team.roles).toHaveBeenCalledTimes(2);
    await expect(demoTeamService.roles("agastya")).rejects.toThrow("unavailable in connected mode");
  } finally {
    act(() => root.unmount());
  }
});
