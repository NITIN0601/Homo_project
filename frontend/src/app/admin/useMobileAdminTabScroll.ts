import { useEffect, useRef } from "react";
import type { AdminTab } from "@core/types";

export function useMobileAdminTabScroll(activeTab: AdminTab) {
  const contentRef = useRef<HTMLDivElement>(null);
  const previousTab = useRef(activeTab);

  useEffect(() => {
    const changed = previousTab.current !== activeTab;
    previousTab.current = activeTab;
    if (!changed || !window.matchMedia("(max-width: 767px)").matches || !contentRef.current) return;

    const headerHeight = document.getElementById("app-navigation")?.getBoundingClientRect().height ?? 0;
    const top = window.scrollY + contentRef.current.getBoundingClientRect().top - headerHeight - 8;
    window.scrollTo({ top: Math.max(0, top), behavior: "instant" });
  }, [activeTab]);

  return contentRef;
}
