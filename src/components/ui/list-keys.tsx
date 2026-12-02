"use client";

/**
 * Keyboard moves for a list (in the style of Linear): J / K (or ↓ / ↑ once
 * a row is lit) move a highlight through the rows, Enter opens the lit row's
 * first link, Esc clears it. Rows are the elements inside marked `data-row`.
 * Nothing happens while typing in a box or while a dialog is open.
 */
import { useEffect, useRef, type ReactNode } from "react";

function typingIn(el: EventTarget | null): boolean {
  const t = el as HTMLElement | null;
  if (!t) return false;
  return t.tagName === "INPUT" || t.tagName === "TEXTAREA" || t.tagName === "SELECT" || t.isContentEditable;
}

export function ListKeys({ children, className }: { children: ReactNode; className?: string }) {
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    let lit = -1;
    const rows = () => Array.from(ref.current?.querySelectorAll<HTMLElement>("[data-row]") ?? []).filter((r) => r.offsetParent !== null);
    const show = (list: HTMLElement[], i: number) => {
      lit = i;
      list.forEach((r, j) => r.toggleAttribute("data-active", j === i));
      list[i]?.scrollIntoView({ block: "nearest" });
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.metaKey || e.ctrlKey || e.altKey || typingIn(e.target) || document.querySelector('[role="dialog"]')) return;
      const list = rows();
      if (!list.length) return;
      const down = e.key === "j" || (lit >= 0 && e.key === "ArrowDown");
      const up = e.key === "k" || (lit >= 0 && e.key === "ArrowUp");
      if (down || up) {
        e.preventDefault();
        const from = Math.min(lit, list.length - 1);
        show(list, from < 0 ? 0 : Math.max(0, Math.min(list.length - 1, from + (down ? 1 : -1))));
      } else if (e.key === "Enter" && lit >= 0 && list[lit]) {
        const link = list[lit].querySelector<HTMLAnchorElement>("a[href]");
        if (link) {
          e.preventDefault();
          link.click();
        }
      } else if (e.key === "Escape" && lit >= 0) {
        show(list, -1);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  return (
    <div ref={ref} className={className}>
      {children}
    </div>
  );
}
