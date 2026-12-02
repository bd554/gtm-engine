"use client";

/**
 * Keeps a shared page fresh: three people work the same Reach out queue.
 * Every half minute, and whenever the window comes back into focus, it asks
 * /api/live whether anything changed (one tiny request) and reloads the page's
 * data only when it did. (Reloading blindly on a timer
 * would rebuild every page each time and make clicks slow.)
 * It waits while someone is typing, has unsaved edits (`paused`) or has a
 * pop-up open, so nothing they're doing is disturbed.
 */
import { useRouter } from "next/navigation";
import { useEffect, useRef } from "react";

function busyTyping(): boolean {
  const el = document.activeElement;
  if (!el) return false;
  const tag = el.tagName;
  return tag === "TEXTAREA" || tag === "SELECT" || (tag === "INPUT" && !["button", "submit", "checkbox", "radio"].includes((el as HTMLInputElement).type));
}

async function stamp(): Promise<string | null> {
  try {
    const r = await fetch("/api/live", { cache: "no-store" });
    if (!r.ok) return null;
    const j = (await r.json()) as { v?: string };
    return typeof j.v === "string" ? j.v : null;
  } catch {
    return null;
  }
}

export function LiveRefresh({ paused = false, every = 30_000 }: { paused?: boolean; every?: number }) {
  const router = useRouter();
  const pausedRef = useRef(paused);
  useEffect(() => {
    pausedRef.current = paused;
  }, [paused]);

  useEffect(() => {
    let last = 0;
    let seen: string | null = null;
    let busy = false;
    let stopped = false;
    // The stamp this page was drawn with, so the first check doesn't reload it.
    void stamp().then((v) => {
      if (seen === null) seen = v;
    });
    const tick = async () => {
      if (busy || stopped) return;
      if (pausedRef.current || document.visibilityState !== "visible" || document.querySelector("dialog[open]") || busyTyping()) return;
      if (Date.now() - last < 5_000) return;
      last = Date.now();
      busy = true;
      const v = await stamp();
      busy = false;
      if (stopped || v === null) return;
      if (seen !== null && v !== seen) router.refresh();
      seen = v;
    };
    const onTick = () => void tick();
    const id = window.setInterval(onTick, every);
    window.addEventListener("focus", onTick);
    document.addEventListener("visibilitychange", onTick);
    return () => {
      stopped = true;
      window.clearInterval(id);
      window.removeEventListener("focus", onTick);
      document.removeEventListener("visibilitychange", onTick);
    };
  }, [router, every]);

  return null;
}
