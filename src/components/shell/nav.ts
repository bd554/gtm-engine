import type { Permission } from "@/lib/rbac";

export type NavItem = { href: string; label: string; perm: Permission; icon: string; badgeKey?: string };
export type NavGroup = { label: string; items: NavItem[] };

/**
 * The sidebar. Each section starts with its dashboard.
 * `icon` is a lucide-react icon name (see sidebar.tsx). Old addresses
 * (/clients, /outbox, /funnel...) redirect in next.config.ts.
 */
export const NAV: NavGroup[] = [
  {
    label: "Daily",
    items: [
      { href: "/", label: "Today", perm: "brief.view", icon: "Sun" },
      { href: "/brief", label: "Brief calendar", perm: "brief.view", icon: "CalendarRange" },
    ],
  },
  {
    label: "Outbound",
    items: [
      { href: "/outbound", label: "Dashboard", perm: "leads.view", icon: "LayoutDashboard" },
      { href: "/outbound/calendar", label: "Tool calendar", perm: "leads.view", icon: "CalendarCheck" },
      { href: "/leads", label: "Leads", perm: "leads.view", icon: "Building2", badgeKey: "newLeads" },
      { href: "/reach-out", label: "Reach out", perm: "outbox.view", icon: "Send", badgeKey: "reachOut" },
      { href: "/networking", label: "Networking", perm: "brief.view", icon: "Users" },
    ],
  },
  {
    label: "Inbound",
    items: [
      { href: "/inbound", label: "Dashboard", perm: "inbound.view", icon: "BarChart3" },
      { href: "/content", label: "Content calendar", perm: "inbound.view", icon: "CalendarDays" },
    ],
  },
  {
    label: "Engine",
    items: [
      { href: "/channels", label: "Channels", perm: "tools.view", icon: "Waypoints" },
      { href: "/tools", label: "Tools & credits", perm: "tools.view", icon: "Gauge" },
    ],
  },
  {
    label: "Admin",
    items: [
      { href: "/team", label: "Team", perm: "team.manage", icon: "UserCog" },
      { href: "/settings", label: "Settings", perm: "settings.manage", icon: "Settings" },
    ],
  },
];
