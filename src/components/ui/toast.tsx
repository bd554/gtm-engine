"use client";

/**
 * Small "Saved" toasts (in the style of Linear and Atlassian flags): a dark
 * pill near the bottom that says what just happened. A success goes away on its
 * own after 2.6 seconds; an error stays until it is closed. Use it for changes
 * that save themselves (a dropdown, a rename), where there is no Save button to
 * show the answer next to. Keep the words short ("Status saved").
 *
 *   toast("Status saved");
 *   toast("Couldn't save that. Try again.", "bad");
 */
import { useEffect, useState } from "react";
import { AlertCircle, Check, X } from "lucide-react";

export type ToastTone = "ok" | "bad";

const EVENT = "hq:toast";

export function toast(message: string, tone: ToastTone = "ok") {
  window.dispatchEvent(new CustomEvent(EVENT, { detail: { message, tone } }));
}

type Item = { id: number; message: string; tone: ToastTone };

/** Mounted once in the app layout. */
export function Toaster() {
  const [items, setItems] = useState<Item[]>([]);

  useEffect(() => {
    let next = 0;
    const timers = new Set<number>();
    const onToast = (e: Event) => {
      const { message, tone } = (e as CustomEvent<{ message: string; tone: ToastTone }>).detail;
      const id = ++next;
      // At most 3 on screen; the same message twice in a row replaces the first.
      setItems((list) => [...list.filter((i) => i.message !== message).slice(-2), { id, message, tone }]);
      if (tone === "bad") return; // errors stay until closed
      const t = window.setTimeout(() => {
        setItems((list) => list.filter((i) => i.id !== id));
        timers.delete(t);
      }, 2600);
      timers.add(t);
    };
    window.addEventListener(EVENT, onToast);
    return () => {
      window.removeEventListener(EVENT, onToast);
      timers.forEach((t) => window.clearTimeout(t));
    };
  }, []);

  return (
    <div
      aria-live="polite"
      className="pointer-events-none fixed inset-x-0 bottom-[calc(4.25rem+env(safe-area-inset-bottom))] z-[60] flex flex-col items-center gap-2 px-4 lg:inset-x-auto lg:right-6 lg:bottom-6 lg:items-end"
    >
      {items.map((i) => (
        <div
          key={i.id}
          role={i.tone === "bad" ? "alert" : "status"}
          className="hq-toast pointer-events-auto flex max-w-[420px] items-center gap-2 rounded-[10px] bg-ink px-3.5 py-2.5 text-[13.5px] font-medium text-white shadow-[0_10px_30px_-8px_rgba(11,14,22,0.45)]"
        >
          {i.tone === "ok" ? <Check size={15} className="shrink-0 text-[#7ee2b0]" aria-hidden /> : <AlertCircle size={15} className="shrink-0 text-[#ff9b9b]" aria-hidden />}
          {i.message}
          {i.tone === "bad" ? (
            <button
              type="button"
              onClick={() => setItems((list) => list.filter((x) => x.id !== i.id))}
              aria-label="Close"
              className="-mr-1 ml-1 inline-flex size-6 items-center justify-center rounded-md text-white/70 hover:bg-white/10 hover:text-white"
            >
              <X size={14} aria-hidden />
            </button>
          ) : null}
        </div>
      ))}
    </div>
  );
}
