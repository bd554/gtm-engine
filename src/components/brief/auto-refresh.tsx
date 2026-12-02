"use client";

import { useEffect } from "react";
import { useRouter } from "next/navigation";

/**
 * Reloads the page's data every few minutes while the tab is open and visible,
 * so a brief half that lands while Today is open shows up by itself.
 * Typed text and open pop-ups are kept (a refresh, not a reload).
 */
export function AutoRefresh({ everySec = 120 }: { everySec?: number }) {
  const router = useRouter();
  useEffect(() => {
    const t = setInterval(() => {
      if (document.visibilityState === "visible") router.refresh();
    }, everySec * 1000);
    return () => clearInterval(t);
  }, [router, everySec]);
  return null;
}
