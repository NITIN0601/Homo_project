// @vitest-environment jsdom
import React, { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Modal } from "../shared/ui/Modal";
import { Button } from "../shared/ui/Button";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

describe("modal keyboard accessibility", () => {
  let container: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
  });

  describe("button loading accessibility", () => {
    let container: HTMLDivElement;
    let root: Root;

    beforeEach(() => {
      container = document.createElement("div");
      document.body.appendChild(container);
      root = createRoot(container);
    });

    afterEach(() => {
      act(() => root.unmount());
      container.remove();
    });

    it("announces loading and restores the original button state afterward", () => {
      const render = (loading: boolean) => act(() => root.render(
        <Button isLoading={loading} loadingLabel="Saving appointment">Save</Button>,
      ));
      render(false);
      const button = container.querySelector("button")!;
      const status = container.querySelector('[role="status"]')!;
      expect(button.disabled).toBe(false);
      expect(status.textContent).toBe("");

      render(true);
      expect(button.disabled).toBe(true);
      expect(button.getAttribute("aria-busy")).toBe("true");
      expect(button.textContent).toBe("Save");
      expect(status.textContent).toBe("Saving appointment");
      expect(status.getAttribute("aria-live")).toBe("polite");

      render(false);
      expect(button.disabled).toBe(false);
      expect(button.hasAttribute("aria-busy")).toBe(false);
      expect(status.textContent).toBe("");
    });

    it("preserves caller-supplied busy and disabled state when not loading", () => {
      act(() => root.render(<Button disabled aria-busy="true">Save</Button>));
      const button = container.querySelector("button")!;
      expect(button.disabled).toBe(true);
      expect(button.getAttribute("aria-busy")).toBe("true");
    });
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
    document.body.style.overflow = "";
  });

  it("traps keyboard focus and restores the trigger on close", () => {
    const trigger = document.createElement("button");
    document.body.appendChild(trigger);
    trigger.focus();
    act(() => root.render(
      <Modal isOpen onClose={() => {}} title="Test dialog">
        <button>First action</button>
        <button>Last action</button>
      </Modal>,
    ));

    const close = document.querySelector<HTMLButtonElement>('[aria-label="Close modal"]')!;
    const last = Array.from(document.querySelectorAll("button")).find((button) => button.textContent === "Last action")!;
    expect(document.activeElement).toBe(close);
    act(() => last.focus());
    act(() => window.dispatchEvent(new KeyboardEvent("keydown", { key: "Tab", bubbles: true })));
    expect(document.activeElement).toBe(close);
    act(() => window.dispatchEvent(new KeyboardEvent("keydown", { key: "Tab", shiftKey: true, bubbles: true })));
    expect(document.activeElement).toBe(last);
    expect(document.body.style.overflow).toBe("hidden");

    act(() => root.render(<Modal isOpen={false} onClose={() => {}}>Hidden</Modal>));
    expect(document.activeElement).toBe(trigger);
    expect(document.body.style.overflow).toBe("");
    trigger.remove();
  });

  it("closes only the topmost dialog and keeps scrolling locked", () => {
    const closeFirst = vi.fn();
    const closeSecond = vi.fn();
    act(() => root.render(
      <>
        <Modal isOpen onClose={closeFirst} title="First">First</Modal>
        <Modal isOpen onClose={closeSecond} title="Second">Second</Modal>
      </>,
    ));

    const dialogs = document.querySelectorAll('[role="dialog"]');
    expect(dialogs[0].getAttribute("aria-labelledby")).not.toBe(dialogs[1].getAttribute("aria-labelledby"));
    act(() => window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })));
    expect(closeFirst).not.toHaveBeenCalled();
    expect(closeSecond).toHaveBeenCalledOnce();

    act(() => root.render(
      <>
        <Modal isOpen onClose={closeFirst} title="First">First</Modal>
        <Modal isOpen={false} onClose={closeSecond} title="Second">Second</Modal>
      </>,
    ));
    expect(document.body.style.overflow).toBe("hidden");
  });

  it("shares focus trapping with drawers and excludes closed drawers from the dialog stack", () => {
    const closeDrawer = vi.fn();
    act(() => root.render(
      <Modal isOpen presentation="drawer" onClose={closeDrawer} title="Cart preview" footer={<button>Checkout</button>}>
        <button>Update item</button>
      </Modal>,
    ));
    const dialog = document.querySelector('[role="dialog"]')!;
    const close = dialog.querySelector('[aria-label="Close modal"]');
    const checkout = Array.from(dialog.querySelectorAll("button")).find((button) => button.textContent === "Checkout")!;
    act(() => checkout.focus());
    act(() => window.dispatchEvent(new KeyboardEvent("keydown", { key: "Tab", bubbles: true })));
    expect(document.activeElement).toBe(close);
    act(() => window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })));
    expect(closeDrawer).toHaveBeenCalledOnce();

    act(() => root.render(
      <Modal isOpen={false} presentation="drawer" onClose={closeDrawer} title="Cart preview">Hidden drawer</Modal>,
    ));
    expect(dialog.isConnected).toBe(true);
    expect(dialog.hasAttribute("inert")).toBe(true);
    expect(document.querySelector('[role="dialog"]')).toBeNull();
    expect(document.querySelector('[data-shared-modal]')).toBeNull();
    expect(document.body.style.overflow).toBe("");
  });
});
