"use client";

import Link, { useLinkStatus } from "next/link";
import { usePathname } from "next/navigation";
import { type ReactNode, useEffect, useState } from "react";
import clsx from "clsx";
import {
  BarChart3,
  Building2,
  CalendarCheck,
  CalendarDays,
  CalendarRange,
  ChevronDown,
  FileText,
  Gauge,
  LayoutDashboard,
  LogOut,
  Menu,
  Search,
  Send,
  Settings,
  Sun,
  UserCog,
  Users,
  Waypoints,
  X,
  type LucideIcon,
} from "lucide-react";
import type { NavGroup } from "./nav";
import { CommandMenu, openCommandMenu } from "./command-menu";
import { business } from "@/config/business";

const ICONS: Record<string, LucideIcon> = {
  BarChart3,
  Building2,
  CalendarCheck,
  CalendarDays,
  CalendarRange,
  FileText,
  Gauge,
  LayoutDashboard,
  Send,
  Settings,
  Sun,
  UserCog,
  Users,
  Waypoints,
};

const COLLAPSED_KEY = "hq.nav.collapsed";

function readCollapsed(): string[] {
  try {
    const v = JSON.parse(localStorage.getItem(COLLAPSED_KEY) ?? "[]");
    return Array.isArray(v) ? v.filter((x) => typeof x === "string") : [];
  } catch {
    return [];
  }
}

/**
 * A sidebar item's look. It lights up the moment it's clicked (useLinkStatus),
 * before the new page arrives, so a click never feels ignored.
 */
function NavItemBody({ active, label, badge, children }: { active: boolean; label: string; badge?: number; children: ReactNode }) {
  const { pending } = useLinkStatus();
  const on = active || pending;
  return (
    <span
      className={clsx(
        "flex items-center gap-2.5 rounded-[10px] px-2.5 py-2 text-[13.5px] font-medium",
        on ? "bg-brand-ui text-white" : "text-white/75 group-hover:bg-white/8 group-hover:text-white",
      )}
    >
      {children}
      <span className="flex-1">{label}</span>
      {badge ? <span className={clsx("rounded-full px-1.5 text-[11px] tabular-nums", on ? "bg-white/25" : "bg-white/12 text-white")}>{badge}</span> : null}
    </span>
  );
}

function isActive(pathname: string, href: string, allHrefs: string[]): boolean {
  if (href === "/") return pathname === "/";
  if (pathname === href) return true;
  if (!pathname.startsWith(href + "/")) return false;
  // Prefer the most specific match (/content/posts over /content).
  return !allHrefs.some((h) => h !== href && h.startsWith(href + "/") && (pathname === h || pathname.startsWith(h + "/")));
}

export function Sidebar({
  groups,
  badges,
  user,
  logout,
}: {
  groups: NavGroup[];
  badges: Record<string, number>;
  user: { name: string; email: string; role: string };
  logout: () => Promise<void>;
}) {
  const pathname = usePathname();
  // The phone drawer is open only on the page where it was opened, so it closes by itself on navigation.
  const [openOn, setOpenOn] = useState<string | null>(null);
  const open = openOn === pathname;
  const setOpen = (v: boolean) => setOpenOn(v ? pathname : null);
  const allHrefs = groups.flatMap((g) => g.items.map((i) => i.href));
  // Sections can be folded away; the choice is remembered in this browser.
  const [collapsed, setCollapsed] = useState<string[]>([]);
  useEffect(() => {
    // Read after mount so the server and first client render match.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setCollapsed(readCollapsed());
  }, []);
  const toggle = (label: string) => {
    const next = collapsed.includes(label) ? collapsed.filter((l) => l !== label) : [...collapsed, label];
    setCollapsed(next);
    try {
      localStorage.setItem(COLLAPSED_KEY, JSON.stringify(next));
    } catch {
      // Private window: folding still works, it just isn't remembered.
    }
  };

  const nav = (
    <div className="flex h-full flex-col">
      <div className="flex items-center justify-between px-5 pt-5 pb-4">
        <Link href="/" className="flex items-center gap-2.5" aria-label={`${business.appName} home`}>
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src="/brand/mark.svg" alt="" className="h-7 w-7 brightness-0 invert" />
          <span className="font-display text-[21px] font-semibold tracking-[-0.02em] text-white">{business.appName}</span>
        </Link>
        <button className="rounded-full p-1.5 text-white/70 hover:text-white lg:hidden" onClick={() => setOpen(false)} aria-label="Close menu">
          <X size={20} />
        </button>
      </div>

      <div className="px-3 pb-3">
        <button
          type="button"
          onClick={() => {
            setOpen(false);
            openCommandMenu();
          }}
          className="flex w-full items-center gap-2.5 rounded-[10px] bg-white/8 px-2.5 py-2 text-left text-[13.5px] text-white/60 hover:bg-white/12 hover:text-white"
        >
          <Search size={16} aria-hidden />
          <span className="flex-1">Search</span>
          <kbd className="hidden rounded-[5px] bg-white/10 px-1.5 font-sans text-[11px] text-white/60 lg:inline">⌘K</kbd>
        </button>
      </div>

      <nav className="flex-1 overflow-y-auto px-3 pb-4" aria-label="Main">
        {groups.map((g) => {
          const hasActive = g.items.some((i) => isActive(pathname, i.href, allHrefs));
          const shut = collapsed.includes(g.label) && !hasActive;
          const groupBadge = shut ? g.items.reduce((n, i) => n + (i.badgeKey ? badges[i.badgeKey] ?? 0 : 0), 0) : 0;
          return (
            <div key={g.label} className="mb-3">
              <button
                type="button"
                onClick={() => toggle(g.label)}
                aria-expanded={!shut}
                className="flex w-full items-center gap-1.5 rounded-[8px] px-2 py-1 text-left text-[11px] font-semibold uppercase tracking-[0.12em] text-white/45 hover:text-white/80"
              >
                <span className="flex-1">{g.label}</span>
                {groupBadge ? <span className="rounded-full bg-white/12 px-1.5 text-[10.5px] tracking-normal text-white tabular-nums">{groupBadge}</span> : null}
                <ChevronDown size={14} aria-hidden className={clsx("transition-transform", shut && "-rotate-90")} />
              </button>
              {shut ? null : (
                <ul className="mt-0.5 space-y-0.5">
                  {g.items.map((item) => {
                    const Icon = ICONS[item.icon] ?? FileText;
                    const active = isActive(pathname, item.href, allHrefs);
                    const badge = item.badgeKey ? badges[item.badgeKey] : 0;
                    return (
                      <li key={item.href}>
                        <Link
                          href={item.href}
                          aria-current={active ? "page" : undefined}
                          className="group block rounded-[10px] focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-white/70"
                        >
                          <NavItemBody active={active} label={item.label} badge={badge}>
                            <Icon size={17} strokeWidth={1.9} aria-hidden />
                          </NavItemBody>
                        </Link>
                      </li>
                    );
                  })}
                </ul>
              )}
            </div>
          );
        })}
      </nav>

      <div className="border-t border-white/10 px-4 py-3">
        <div className="flex items-center gap-2.5">
          <div className="flex h-8 w-8 items-center justify-center rounded-full bg-white/12 text-[13px] font-semibold text-white">
            {(user.name || user.email).slice(0, 1).toUpperCase()}
          </div>
          <div className="min-w-0 flex-1">
            <p className="truncate text-[13px] font-medium text-white">{user.name || user.email.split("@")[0]}</p>
            <p className="truncate text-[11.5px] text-white/50">{user.role === "admin" ? "Admin" : "Member"}</p>
          </div>
          <form action={logout}>
            <button type="submit" className="rounded-full p-1.5 text-white/60 hover:bg-white/10 hover:text-white" aria-label="Sign out" title="Sign out">
              <LogOut size={17} />
            </button>
          </form>
        </div>
      </div>
    </div>
  );

  return (
    <>
      <CommandMenu groups={groups} />

      {/* Phone top bar: the name and search. The pages live in the tab bar at the bottom. */}
      <div className="sticky top-0 z-30 flex items-center justify-between bg-ink px-4 pt-[max(0.75rem,env(safe-area-inset-top))] pb-3 lg:hidden">
        <Link href="/" className="font-display text-[19px] font-semibold text-white">
          {business.appName}
        </Link>
        <button onClick={openCommandMenu} className="-mr-1.5 flex h-10 w-10 items-center justify-center rounded-full text-white/85 hover:text-white" aria-label="Search pages and leads">
          <Search size={21} />
        </button>
      </div>

      <PhoneTabBar groups={groups} badges={badges} pathname={pathname} allHrefs={allHrefs} onMore={() => setOpen(true)} moreActive={open} />

      {/* Desktop sidebar */}
      <aside className="fixed inset-y-0 left-0 z-20 hidden w-[232px] bg-ink lg:block">{nav}</aside>

      {/* Phone drawer */}
      {open ? (
        <div className="fixed inset-0 z-40 lg:hidden">
          <button className="absolute inset-0 bg-ink/50" onClick={() => setOpen(false)} aria-label="Close menu" />
          <aside className="absolute inset-y-0 left-0 w-[280px] max-w-[85vw] bg-ink">{nav}</aside>
        </div>
      ) : null}
    </>
  );
}

/** The four pages used most on a phone, then "More" for the rest (the full menu). */
const TAB_HREFS = ["/", "/leads", "/reach-out", "/inbound"];
const TAB_LABEL: Record<string, string> = { "/": "Today", "/leads": "Leads", "/reach-out": "Reach out", "/inbound": "Inbound" };

function PhoneTabBar({
  groups,
  badges,
  pathname,
  allHrefs,
  onMore,
  moreActive,
}: {
  groups: NavGroup[];
  badges: Record<string, number>;
  pathname: string;
  allHrefs: string[];
  onMore: () => void;
  moreActive: boolean;
}) {
  const items = groups.flatMap((g) => g.items).filter((i) => TAB_HREFS.includes(i.href));
  items.sort((a, b) => TAB_HREFS.indexOf(a.href) - TAB_HREFS.indexOf(b.href));
  const inTabs = items.some((i) => isActive(pathname, i.href, allHrefs));
  return (
    <nav
      aria-label="Main pages"
      className="fixed inset-x-0 bottom-0 z-30 border-t border-line/80 bg-paper/95 pb-[env(safe-area-inset-bottom)] backdrop-blur-md lg:hidden"
    >
      <ul className="mx-auto flex max-w-[560px] items-stretch">
        {items.map((item) => {
          const Icon = ICONS[item.icon] ?? FileText;
          const on = isActive(pathname, item.href, allHrefs);
          const badge = item.badgeKey ? badges[item.badgeKey] : 0;
          return (
            <li key={item.href} className="flex-1">
              <Link href={item.href} aria-current={on ? "page" : undefined} className="flex h-14 flex-col items-center justify-center gap-0.5">
                <TabBody on={on} label={TAB_LABEL[item.href] ?? item.label} badge={badge}>
                  <Icon size={21} strokeWidth={on ? 2.2 : 1.8} aria-hidden />
                </TabBody>
              </Link>
            </li>
          );
        })}
        <li className="flex-1">
          <button type="button" onClick={onMore} className="flex h-14 w-full flex-col items-center justify-center gap-0.5" aria-label="More pages">
            <span className={clsx("flex flex-col items-center gap-0.5", moreActive || !inTabs ? "text-ink" : "text-muted")}>
              <Menu size={21} strokeWidth={moreActive || !inTabs ? 2.2 : 1.8} aria-hidden />
              <span className="text-[11px] font-medium">More</span>
            </span>
          </button>
        </li>
      </ul>
    </nav>
  );
}

/** A tab's look; it lights up the moment it's tapped, like the sidebar. */
function TabBody({ on, label, badge, children }: { on: boolean; label: string; badge?: number; children: ReactNode }) {
  const { pending } = useLinkStatus();
  const lit = on || pending;
  return (
    <span className={clsx("relative flex flex-col items-center gap-0.5", lit ? "text-brand-text" : "text-muted")}>
      {children}
      {badge ? (
        <span className="absolute -top-1 left-[calc(50%+6px)] min-w-[18px] rounded-full bg-brand-ui px-1 text-center text-[10.5px] leading-[16px] font-semibold text-white tabular-nums ring-2 ring-paper">
          {badge > 99 ? "99+" : badge}
        </span>
      ) : null}
      <span className="text-[11px] font-medium">{label}</span>
    </span>
  );
}
