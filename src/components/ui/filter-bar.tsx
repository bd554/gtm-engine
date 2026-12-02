"use client";

/**
 * One row of filters that applies itself: changing a dropdown reloads the
 * list at once, the search box applies on Enter (or after a short pause).
 * No "Filter" button. Put Input/Select controls inside, without labels: each
 * select's placeholder says what it filters ("All statuses").
 *
 *   <FilterBar action="/leads" hidden={{ view: "board" }} clearHref="/leads?view=board" filtered={true}>
 *     <Input name="q" type="search" placeholder="Search" />
 *     <Select name="status" placeholder="All statuses" options={...} />
 *   </FilterBar>
 *
 * `more` holds the secondary dropdowns. On a phone they fold behind a
 * "Filters" button (with how many are set) so the list starts near the top;
 * on wider screens they sit in the row.
 */
import { useEffect, useRef, useState, useTransition, type ReactNode } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { ChevronDown, Loader2, SlidersHorizontal } from "lucide-react";
import clsx from "clsx";
import { buttonClass } from "./button";

export function FilterBar({
  action,
  hidden = {},
  children,
  clearHref,
  filtered = false,
  className,
  right,
  more,
  moreActive = 0,
}: {
  action: string;
  hidden?: Record<string, string | undefined>;
  children: ReactNode;
  clearHref?: string;
  filtered?: boolean;
  className?: string;
  /** Something to pin to the right end of the row (a view switcher, a count). */
  right?: ReactNode;
  /** Secondary filters: folded behind a "Filters" button on a phone. */
  more?: ReactNode;
  /** How many of the `more` filters are set (shown on the phone button). */
  moreActive?: number;
}) {
  const router = useRouter();
  const searchParams = useSearchParams();
  const [pending, startTransition] = useTransition();
  const form = useRef<HTMLFormElement>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [open, setOpen] = useState(false);

  // Search boxes keep what's being typed (and the cursor) while the list
  // reloads; when the address changes some other way (Clear, Back), they
  // follow it. Pages must not key the bar on the search text, or the box is
  // rebuilt mid-typing and loses the cursor.
  useEffect(() => {
    const f = form.current;
    if (!f) return;
    for (const el of f.querySelectorAll<HTMLInputElement>('input[type="search"]')) {
      if (el === document.activeElement) continue;
      const v = searchParams.get(el.name) ?? "";
      if (el.value !== v) el.value = v;
    }
  }, [searchParams]);

  const apply = () => {
    const f = form.current;
    if (!f) return;
    const params = new URLSearchParams();
    for (const [k, v] of new FormData(f).entries()) {
      if (typeof v === "string" && v.trim()) params.set(k, v.trim());
    }
    const qs = params.toString();
    startTransition(() => router.push(qs ? `${action}?${qs}` : action));
  };

  return (
    <form
      ref={form}
      action={action}
      method="get"
      role="search"
      onSubmit={(e) => {
        e.preventDefault();
        apply();
      }}
      onChange={(e) => {
        const t = e.target as unknown as HTMLInputElement;
        if (timer.current) clearTimeout(timer.current);
        // Typing waits for a pause; dropdowns and checkboxes apply at once.
        timer.current = setTimeout(apply, t.type === "search" || t.type === "text" ? 600 : 0);
      }}
      className={clsx("mb-4 flex flex-wrap items-center gap-2 [&>*]:w-auto", className)}
    >
      {Object.entries(hidden).map(([k, v]) => (v ? <input key={k} type="hidden" name={k} value={v} /> : null))}
      {children}
      {more ? (
        <>
          <button
            type="button"
            onClick={() => setOpen((o) => !o)}
            aria-expanded={open}
            className={buttonClass("outline", "md", clsx("shrink-0 sm:hidden", moreActive && "border-ink"))}
          >
            <SlidersHorizontal size={15} aria-hidden />
            Filters{moreActive ? ` · ${moreActive}` : ""}
            <ChevronDown size={15} aria-hidden className={clsx("transition-transform", open && "rotate-180")} />
          </button>
          <div className={clsx(open ? "grid" : "hidden", "basis-full grid-cols-2 gap-2 [&>*]:min-w-0 sm:contents sm:[&>*]:w-auto")}>{more}</div>
        </>
      ) : null}
      {filtered && clearHref ? (
        <Link href={clearHref} className={buttonClass("ghost", "md")}>
          Clear
        </Link>
      ) : null}
      {pending ? (
        <span className="inline-flex items-center text-muted" role="status" aria-label="Updating the list">
          <Loader2 size={16} className="animate-spin" aria-hidden />
        </span>
      ) : null}
      {right ? <div className="ml-auto flex items-center gap-2">{right}</div> : null}
    </form>
  );
}
