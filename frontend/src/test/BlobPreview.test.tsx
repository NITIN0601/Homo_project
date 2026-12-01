// @vitest-environment jsdom
import React, { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useBlobPreview } from "../shared/hooks/useBlobPreview";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

let setPreviewFile: ((file: File | null) => void) | undefined;

const PreviewHarness = () => {
  const preview = useBlobPreview();
  setPreviewFile = preview.setPreviewFile;
  return <span data-preview-url={preview.previewUrl ?? ""} />;
};

describe("useBlobPreview", () => {
  let container: HTMLDivElement;
  let root: Root | null;
  let createObjectUrl: ReturnType<typeof vi.fn>;
  let revokeObjectUrl: ReturnType<typeof vi.fn>;
  let originalCreateDescriptor: PropertyDescriptor | undefined;
  let originalRevokeDescriptor: PropertyDescriptor | undefined;

  beforeEach(() => {
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
    createObjectUrl = vi.fn();
    revokeObjectUrl = vi.fn();
    originalCreateDescriptor = Object.getOwnPropertyDescriptor(URL, "createObjectURL");
    originalRevokeDescriptor = Object.getOwnPropertyDescriptor(URL, "revokeObjectURL");
    Object.defineProperty(URL, "createObjectURL", { configurable: true, value: createObjectUrl });
    Object.defineProperty(URL, "revokeObjectURL", { configurable: true, value: revokeObjectUrl });
  });

  afterEach(() => {
    if (root) act(() => root?.unmount());
    container.remove();
    root = null;
    setPreviewFile = undefined;
    if (originalCreateDescriptor) {
      Object.defineProperty(URL, "createObjectURL", originalCreateDescriptor);
    } else {
      Reflect.deleteProperty(URL, "createObjectURL");
    }
    if (originalRevokeDescriptor) {
      Object.defineProperty(URL, "revokeObjectURL", originalRevokeDescriptor);
    } else {
      Reflect.deleteProperty(URL, "revokeObjectURL");
    }
  });

  const updatePreview = (file: File | null) => {
    if (!setPreviewFile) throw new Error("Preview hook was not mounted.");
    act(() => setPreviewFile(file));
  };

  it("revokes the replaced preview and the active preview on unmount", () => {
    createObjectUrl.mockReturnValueOnce("blob:first").mockReturnValueOnce("blob:second");
    act(() => root?.render(<PreviewHarness />));

    updatePreview(new File(["first"], "first.png"));
    expect(container.querySelector("span")?.getAttribute("data-preview-url")).toBe("blob:first");
    updatePreview(new File(["second"], "second.png"));

    expect(revokeObjectUrl).toHaveBeenNthCalledWith(1, "blob:first");
    act(() => root?.unmount());
    root = null;
    expect(revokeObjectUrl).toHaveBeenNthCalledWith(2, "blob:second");
  });

  it("revokes a preview when cleared without revoking it again on unmount", () => {
    createObjectUrl.mockReturnValueOnce("blob:preview");
    act(() => root?.render(<PreviewHarness />));

    updatePreview(new File(["preview"], "preview.png"));
    updatePreview(null);
    expect(revokeObjectUrl).toHaveBeenCalledOnce();
    expect(revokeObjectUrl).toHaveBeenCalledWith("blob:preview");
  });
});
