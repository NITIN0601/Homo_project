import React from "react";
import { renderToString } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

const config = vi.hoisted(() => ({ mockMode: false }));

vi.mock("../core/config", async (importOriginal) => {
  const original = await importOriginal<typeof import("../core/config")>();
  return {
    ...original,
    get USE_MOCK_DATA() { return config.mockMode; },
  };
});

import { LoginForm } from "../domains/iam-auth/components/LoginForm";

describe("LoginForm demo controls", () => {
  const render = () => renderToString(
    <LoginForm
      emailInputRef={React.createRef<HTMLInputElement>()}
      loading={false}
      onLogin={async () => {}}
      onGoogleSignIn={async () => {}}
      onSwitchToRegister={() => {}}
      onQuickDemoLogin={() => {}}
    />,
  );

  it("does not display demo sign-in in real-data mode", () => {
    config.mockMode = false;
    expect(render()).not.toContain("Simulate Login");
  });

  it("retains demo sign-in in mock mode", () => {
    config.mockMode = true;
    expect(render()).toContain("Simulate Login");
  });
});
