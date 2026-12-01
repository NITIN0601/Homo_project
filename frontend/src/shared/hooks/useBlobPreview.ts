import { useCallback, useEffect, useRef, useState } from "react";

export function useBlobPreview() {
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const activeUrlRef = useRef<string | null>(null);

  const setPreviewFile = useCallback((file: File | null) => {
    const nextUrl = file ? URL.createObjectURL(file) : null;
    const activeUrl = activeUrlRef.current;
    if (activeUrl?.startsWith("blob:")) {
      URL.revokeObjectURL(activeUrl);
    }

    activeUrlRef.current = nextUrl;
    setPreviewUrl(nextUrl);
  }, []);

  useEffect(() => {
    return () => {
      const activeUrl = activeUrlRef.current;
      if (activeUrl?.startsWith("blob:")) {
        URL.revokeObjectURL(activeUrl);
      }
    };
  }, []);

  return { previewUrl, setPreviewFile };
}
