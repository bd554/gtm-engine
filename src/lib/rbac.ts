/**
 * Roles and permissions.
 *
 * Two roles:
 * - admin: everything.
 * - member: the permissions an admin ticks on the Team page.
 *
 * The default for members below is "everything except Team and Settings";
 * an admin can tick more on the Team page without code changes.
 */

export const PERMISSIONS = [
  { key: "brief.view", label: "See the daily brief and Networking" },
  { key: "leads.view", label: "See leads" },
  { key: "leads.edit", label: "Add and edit leads and people" },
  { key: "outbox.view", label: "See Reach out (email drafts and DMs)" },
  { key: "outbox.send", label: "Edit email drafts and press Send" },
  { key: "inbound.view", label: "See the content calendar and Inbound dashboard" },
  { key: "inbound.edit", label: "Plan posts and upload screenshots" },
  { key: "tools.view", label: "See channels and tool credits" },
  { key: "playbook.edit", label: "Edit channels" },
  { key: "team.manage", label: "Invite people and change roles" },
  { key: "settings.manage", label: "Change settings and see which keys are connected" },
] as const;

export type Permission = (typeof PERMISSIONS)[number]["key"];
export type Role = "admin" | "member";

export const ALL_PERMISSIONS = PERMISSIONS.map((p) => p.key) as Permission[];

export const DEFAULT_MEMBER_PERMISSIONS: Permission[] = ALL_PERMISSIONS.filter(
  (p) => p !== "team.manage" && p !== "settings.manage",
);

export function permissionsFor(role: string, memberPermissions: Permission[]): Set<Permission> {
  if (role === "admin") return new Set(ALL_PERMISSIONS);
  return new Set(memberPermissions.filter((p) => ALL_PERMISSIONS.includes(p)));
}
