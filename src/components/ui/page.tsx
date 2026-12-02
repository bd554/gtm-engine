import Link from "next/link";
import clsx from "clsx";
import type { ReactNode } from "react";

/**
 * Page title row: title and one plain line under it on the left, the page's
 * actions on the right. `eyebrow` is accepted for older pages but not shown:
 * the sidebar already says where you are.
 */
export function PageHeader({
  title,
  description,
  actions,
}: {
  title: ReactNode;
  eyebrow?: ReactNode;
  description?: ReactNode;
  actions?: ReactNode;
}) {
  return (
    <div className="mb-5 flex flex-wrap items-center justify-between gap-x-6 gap-y-3 sm:mb-6">
      <div className="min-w-0">
        <h1 className="font-display text-[24px] leading-[1.15] font-semibold tracking-[-0.02em] text-ink sm:text-[26px]">{title}</h1>
        {/* Phones: one line of description at most, so the content starts higher. */}
        {description ? <p className="mt-1 line-clamp-1 text-[13.5px] text-muted sm:line-clamp-none sm:text-[14px]">{description}</p> : null}
      </div>
      {actions ? <div className="flex flex-wrap items-center gap-2">{actions}</div> : null}
    </div>
  );
}

export function EmptyState({ title, children, action }: { title: ReactNode; children?: ReactNode; action?: ReactNode }) {
  return (
    <div className="flex flex-col items-center justify-center px-6 py-12 text-center">
      <p className="font-display text-[17px] font-semibold text-ink">{title}</p>
      {children ? <div className="mt-1.5 max-w-md text-[13.5px] text-muted">{children}</div> : null}
      {action ? <div className="mt-4">{action}</div> : null}
    </div>
  );
}

/** A coloured banner: what's not connected yet, warnings, confirmations. */
export function Notice({
  tone = "info",
  title,
  children,
  className,
}: {
  tone?: "info" | "warn" | "ok" | "bad";
  title?: ReactNode;
  children?: ReactNode;
  className?: string;
}) {
  const styles = {
    info: "border-brand/25 bg-brand-soft/60 text-ink",
    warn: "border-warn/50 bg-warn-soft text-ink",
    ok: "border-ok/40 bg-ok-soft text-ink",
    bad: "border-bad/40 bg-bad-soft text-ink",
  }[tone];
  return (
    <div className={clsx("rounded-[12px] border px-4 py-3 text-[13.5px]", styles, className)}>
      {title ? <p className="font-semibold">{title}</p> : null}
      {children ? <div className={clsx(title && "mt-0.5", "text-ink-2")}>{children}</div> : null}
    </div>
  );
}

/** One number with a label. `delta` is a small "+12% vs last week" line. */
export function Stat({
  label,
  value,
  sub,
  href,
  emphasis = false,
  delta,
}: {
  label: ReactNode;
  value: ReactNode;
  sub?: ReactNode;
  href?: string;
  emphasis?: boolean;
  delta?: { text: string; good: boolean | null };
}) {
  const inner = (
    <>
      <p className="truncate text-[12.5px] font-medium text-muted sm:text-[13px]">{label}</p>
      <p className={clsx("mt-1 font-display text-[24px] leading-none sm:text-[28px] font-semibold tabular-nums tracking-[-0.02em]", emphasis ? "text-brand-text" : "text-ink")}>
        {value}
      </p>
      {delta ? (
        <p className={clsx("mt-1.5 text-[12.5px] font-medium", delta.good === null ? "text-muted" : delta.good ? "text-[#1d7a51]" : "text-bad")}>{delta.text}</p>
      ) : null}
      {sub ? <p className="mt-1 line-clamp-1 text-[12.5px] text-muted sm:line-clamp-none">{sub}</p> : null}
    </>
  );
  const cls = "block min-w-0 rounded-[14px] border border-line bg-paper px-3.5 py-3 transition-colors sm:px-4 sm:py-3.5";
  return href ? (
    <Link href={href} className={clsx(cls, "hover:border-ink")}>
      {inner}
    </Link>
  ) : (
    <div className={cls}>{inner}</div>
  );
}

export function StatGrid({ children, cols = 4 }: { children: ReactNode; cols?: 2 | 3 | 4 | 5 }) {
  const c = { 2: "sm:grid-cols-2", 3: "sm:grid-cols-3", 4: "sm:grid-cols-2 lg:grid-cols-4", 5: "sm:grid-cols-3 lg:grid-cols-5" }[cols];
  return <div className={clsx("grid grid-cols-2 gap-3", c)}>{children}</div>;
}

/**
 * The one switcher style: a grey track with the chosen option in white.
 * Every option is a link, so each view has its own URL (List / Board, Email / DMs, This week / This month...).
 */
export function Segmented({
  items,
  active,
  className,
  label = "Views",
}: {
  items: { href: string; label: ReactNode; key: string; count?: number; icon?: ReactNode }[];
  active: string;
  className?: string;
  label?: string;
}) {
  return (
    <nav className={clsx("inline-flex max-w-full items-center gap-1 overflow-x-auto rounded-[12px] bg-cream-deep p-1 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden", className)} aria-label={label}>
      {items.map((t) => {
        const on = t.key === active;
        return (
          <Link
            key={t.key}
            href={t.href}
            aria-current={on ? "page" : undefined}
            className={clsx(
              "inline-flex h-8 shrink-0 items-center gap-1.5 rounded-[9px] px-3 text-[13.5px] font-medium whitespace-nowrap",
              on ? "bg-paper text-ink shadow-[0_1px_2px_rgba(11,14,22,0.12)]" : "text-ink-2 hover:text-ink",
            )}
          >
            {t.icon}
            {t.label}
            {t.count !== undefined ? (
              <span className={clsx("rounded-full px-1.5 text-[11.5px] tabular-nums", on ? "bg-brand-soft text-brand" : "bg-paper/70 text-muted")}>{t.count}</span>
            ) : null}
          </Link>
        );
      })}
    </nav>
  );
}

/** Tabs that are links (older name for Segmented, with a gap below). */
export function TabNav({ tabs, active }: { tabs: { href: string; label: ReactNode; key: string; count?: number }[]; active: string }) {
  return <Segmented items={tabs} active={active} className="mb-5" label="Sections" />;
}

/** Label/value pairs, e.g. on a lead's detail page. */
export function KeyValue({ items, cols = 2 }: { items: { label: ReactNode; value: ReactNode }[]; cols?: 2 | 3 }) {
  return (
    <dl className={clsx("grid grid-cols-1 gap-x-6 gap-y-3 sm:grid-cols-2", cols === 3 && "lg:grid-cols-3")}>
      {items.map((it, i) => (
        <div key={i} className="min-w-0">
          <dt className="text-[12.5px] font-medium text-muted">{it.label}</dt>
          <dd className="mt-0.5 break-words text-[14px] text-ink">{it.value || <span className="text-muted">–</span>}</dd>
        </div>
      ))}
    </dl>
  );
}

/** External link that opens in a new tab, shortened for display. */
export function ExtLink({ href, children, className }: { href: string; children?: ReactNode; className?: string }) {
  if (!href) return null;
  const label = children ?? href.replace(/^https?:\/\/(www\.)?/, "").replace(/\/$/, "");
  return (
    <a href={href} target="_blank" rel="noopener noreferrer" className={clsx("break-all text-brand-text underline-offset-2 hover:underline", className)}>
      {label}
    </a>
  );
}

/** Section heading inside a page. */
export function SectionTitle({ children, actions, className }: { children: ReactNode; actions?: ReactNode; className?: string }) {
  return (
    <div className={clsx("mt-8 mb-3 flex flex-wrap items-center justify-between gap-2", className)}>
      <h2 className="font-display text-[18px] font-semibold tracking-[-0.01em] text-ink">{children}</h2>
      {actions}
    </div>
  );
}

/** Small grey line of help text under a section. */
export function Hint({ children, className }: { children: ReactNode; className?: string }) {
  return <p className={clsx("text-[13px] text-muted", className)}>{children}</p>;
}
