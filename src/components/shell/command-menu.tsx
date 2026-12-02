"use client";

/**
 * The command menu (⌘K): one box to jump to any
 * page or open any lead.
 *
 * - ⌘K / Ctrl+K opens it anywhere; the sidebar's "Search" and the phone's
 *   search icon open it too (they fire the "hq:command" event).
 * - "/" puts the cursor in the page's own search box, when it has one.
 * - "g" then a letter jumps: t Today, l Leads, r Reach out, i Inbound,
 *   c Content calendar, b Brief calendar.
 * - In the Leads table, J / K move through rows and Enter opens one (ListKeys).
 */
import { useCallback, useEffect, useMemo, useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import clsx from "clsx";
import { ArrowRight, Building2, CornerDownLeft, FileText, Loader2, Search } from "lucide-react";
import type { NavGroup } from "./nav";
import { searchLeadsQuick, type QuickLead } from "./actions";

export const COMMAND_EVENT = "hq:command";

/** Open the command menu from anywhere (a button, a link). */
export function openCommandMenu() {
  window.dispatchEvent(new Event(COMMAND_EVENT));
}

const GO_KEYS: Record<string, string> = { t: "/", l: "/leads", r: "/reach-out", i: "/inbound", c: "/content", b: "/brief" };

type Row =
  | { kind: "page"; key: string; label: string; hint: string; href: string }
  | { kind: "lead"; key: string; label: string; hint: string; href: string; tier: string }
  | { kind: "search"; key: string; label: string; hint: string; href: string };

function typingIn(el: EventTarget | null): boolean {
  const t = el as HTMLElement | null;
  if (!t) return false;
  const tag = t.tagName;
  return tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT" || t.isContentEditable;
}

const TIER_DOT: Record<string, string> = { Hot: "bg-bad", Warm: "bg-warn", Grow: "bg-brand-ui", Park: "bg-idle" };

export function CommandMenu({ groups }: { groups: NavGroup[] }) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState("");
  const [leads, setLeads] = useState<QuickLead[]>([]);
  const [active, setActive] = useState(0);
  const [searching, startSearch] = useTransition();
  const input = useRef<HTMLInputElement>(null);
  const goPending = useRef<number | null>(null);
  const canSearchLeads = groups.some((g) => g.items.some((i) => i.href === "/leads"));

  const close = useCallback(() => {
    setOpen(false);
    setQ("");
    setLeads([]);
    setActive(0);
  }, []);

  // Keyboard: ⌘K, "/", "g x", Escape.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        setOpen((o) => !o);
        return;
      }
      if (open || e.metaKey || e.ctrlKey || e.altKey || typingIn(e.target)) return;
      if (e.key === "/") {
        const box = document.querySelector<HTMLInputElement>('main input[type="search"]');
        if (box) {
          e.preventDefault();
          box.focus();
          box.select();
        }
        return;
      }
      if (goPending.current !== null && GO_KEYS[e.key]) {
        e.preventDefault();
        window.clearTimeout(goPending.current);
        goPending.current = null;
        router.push(GO_KEYS[e.key]);
        return;
      }
      if (e.key === "g") {
        goPending.current = window.setTimeout(() => (goPending.current = null), 1200);
      }
    };
    const onOpen = () => setOpen(true);
    window.addEventListener("keydown", onKey);
    window.addEventListener(COMMAND_EVENT, onOpen);
    return () => {
      window.removeEventListener("keydown", onKey);
      window.removeEventListener(COMMAND_EVENT, onOpen);
    };
  }, [open, router]);

  useEffect(() => {
    if (open) requestAnimationFrame(() => input.current?.focus());
  }, [open]);

  // Lead search, after a short pause in typing.
  useEffect(() => {
    if (!open || !canSearchLeads) return;
    const term = q.trim();
    const t = window.setTimeout(() => {
      if (term.length < 2) {
        setLeads([]);
        return;
      }
      startSearch(async () => {
        const found = await searchLeadsQuick(term);
        setLeads(found);
      });
    }, 160);
    return () => window.clearTimeout(t);
  }, [q, open, canSearchLeads]);

  const rows = useMemo<Row[]>(() => {
    const term = q.trim().toLowerCase();
    const pages: Row[] = groups.flatMap((g) =>
      g.items
        .filter((i) => !term || i.label.toLowerCase().includes(term) || g.label.toLowerCase().includes(term))
        .map((i) => ({ kind: "page" as const, key: `p:${i.href}`, label: i.label === "Dashboard" ? `${g.label} dashboard` : i.label, hint: g.label, href: i.href })),
    );
    const leadRows: Row[] = leads.map((l) => ({ kind: "lead" as const, key: `l:${l.id}`, label: l.title, hint: [l.sub, l.status].filter(Boolean).join(" · "), href: `/leads/${l.id}`, tier: l.tier }));
    const search: Row[] = canSearchLeads && term.length >= 2 ? [{ kind: "search", key: "s", label: `Search all leads for “${q.trim()}”`, hint: "Leads", href: `/leads?q=${encodeURIComponent(q.trim())}` }] : [];
    return [...leadRows, ...pages.slice(0, term ? 6 : 20), ...search];
  }, [groups, leads, q, canSearchLeads]);

  const go = (row: Row | undefined) => {
    if (!row) return;
    close();
    router.push(row.href);
  };

  if (!open) return null;
  const current = Math.min(active, Math.max(0, rows.length - 1));

  return (
    <div className="fixed inset-0 z-50 flex items-start justify-center px-3 pt-[10vh] sm:pt-[14vh]" role="dialog" aria-modal="true" aria-label="Jump to a page or lead">
      <button type="button" className="absolute inset-0 cursor-default bg-ink/40 backdrop-blur-[2px]" aria-label="Close" onClick={close} tabIndex={-1} />
      <div className="relative w-full max-w-[580px] overflow-hidden rounded-[14px] border border-line bg-paper shadow-[0_24px_60px_-12px_rgba(11,14,22,0.35)]">
        <div className="flex items-center gap-2.5 border-b border-line/70 px-4">
          {searching ? <Loader2 size={17} className="shrink-0 animate-spin text-muted" aria-hidden /> : <Search size={17} className="shrink-0 text-muted" aria-hidden />}
          <input
            ref={input}
            value={q}
            onChange={(e) => {
              setQ(e.target.value);
              setActive(0);
            }}
            onKeyDown={(e) => {
              if (e.key === "Escape") {
                e.preventDefault();
                close();
              } else if (e.key === "ArrowDown") {
                e.preventDefault();
                setActive((a) => Math.min(a + 1, rows.length - 1));
              } else if (e.key === "ArrowUp") {
                e.preventDefault();
                setActive((a) => Math.max(a - 1, 0));
              } else if (e.key === "Enter") {
                e.preventDefault();
                go(rows[current]);
              }
            }}
            placeholder={canSearchLeads ? "Jump to a page or find a lead…" : "Jump to a page…"}
            className="h-13 min-w-0 flex-1 bg-transparent text-[16px] text-ink placeholder:text-muted/80 focus:outline-none focus-visible:outline-none sm:text-[15px]"
            role="combobox"
            aria-expanded="true"
            aria-controls="hq-command-list"
            aria-activedescendant={rows[current] ? `hq-cmd-${rows[current].key}` : undefined}
            autoComplete="off"
            spellCheck={false}
            // The global :focus-visible ring would draw a box inside the panel; the panel itself shows focus.
            style={{ outline: "none" }}
          />
          <kbd className="hidden rounded-[6px] border border-line px-1.5 py-0.5 text-[11px] text-muted sm:inline">Esc</kbd>
        </div>
        <ul id="hq-command-list" role="listbox" className="max-h-[min(60vh,420px)] overflow-y-auto p-1.5">
          {rows.length === 0 ? (
            <li className="px-3 py-6 text-center text-[13.5px] text-muted">{searching ? "Looking…" : "Nothing matches. Try a company, a name or a city."}</li>
          ) : (
            rows.map((r, i) => {
              const on = i === current;
              const Icon = r.kind === "lead" ? Building2 : r.kind === "search" ? Search : FileText;
              return (
                <li
                  key={r.key}
                  id={`hq-cmd-${r.key}`}
                  role="option"
                  aria-selected={on}
                  onMouseMove={() => setActive(i)}
                  onClick={() => go(r)}
                  className={clsx("flex cursor-pointer items-center gap-3 rounded-[9px] px-3 py-2.5", on ? "bg-cream" : "")}
                >
                  <Icon size={16} className="shrink-0 text-muted" aria-hidden />
                  <span className="min-w-0 flex-1">
                    <span className="flex items-center gap-2">
                      <span className="truncate text-[14px] font-medium text-ink">{r.label}</span>
                      {r.kind === "lead" ? <span className={clsx("h-1.5 w-1.5 shrink-0 rounded-full", TIER_DOT[r.tier] ?? "bg-idle")} title={r.tier} /> : null}
                    </span>
                    {r.hint ? <span className="block truncate text-[12.5px] text-muted">{r.hint}</span> : null}
                  </span>
                  {on ? <CornerDownLeft size={14} className="shrink-0 text-muted" aria-hidden /> : <ArrowRight size={14} className="shrink-0 text-transparent" aria-hidden />}
                </li>
              );
            })
          )}
        </ul>
        <div className="hidden items-center gap-4 border-t border-line/70 px-4 py-2 text-[11.5px] text-muted sm:flex">
          <span>
            <kbd className="font-sans">↑↓</kbd> to move · <kbd className="font-sans">Enter</kbd> to open
          </span>
          <span className="ml-auto">
            <kbd className="font-sans">G</kbd> then <kbd className="font-sans">L</kbd> Leads · <kbd className="font-sans">R</kbd> Reach out · <kbd className="font-sans">J</kbd> <kbd className="font-sans">K</kbd> rows · <kbd className="font-sans">/</kbd> search
          </span>
        </div>
      </div>
    </div>
  );
}
