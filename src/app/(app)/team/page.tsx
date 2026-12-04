import { sendingDomain } from "@/lib/sender";
import { asc, eq, gt, sql } from "drizzle-orm";
import { LogOut, Plus } from "lucide-react";
import { getDb, schema } from "@/db";
import { business } from "@/config/business";
import { requirePermission } from "@/lib/auth";
import { fmtAgo, fmtDate, fmtDateTime } from "@/lib/dates";
import { env } from "@/lib/env";
import { ALL_PERMISSIONS, DEFAULT_MEMBER_PERMISSIONS, PERMISSIONS, type Permission } from "@/lib/rbac";
import { getSetting } from "@/lib/settings";
import { Badge, Card, CardBody, CardHeader, Checkbox, ChoiceChips, Field, Input, Notice, PageHeader } from "@/components/ui";
import { ActionModal } from "@/components/admin/action-modal";
import { MemberPermsForm } from "@/components/admin/member-perms-form";
import { addPerson, saveMemberPermissions, signOutEverywhere, updatePerson } from "./actions";

export const metadata = { title: "Team" };

const ROLES = [
  { value: "member", label: "Member" },
  { value: "admin", label: "Admin" },
];
const ROLE_HINT = "Admins can do everything, including Team and Settings. Members can do what's ticked under What members can do.";

/** The member ticks, grouped the way the sidebar is. */
const PERM_GROUPS: { title: string; keys: Permission[] }[] = [
  { title: "Daily and outbound", keys: ["brief.view", "leads.view", "leads.edit", "outbox.view", "outbox.send"] },
  { title: "Inbound", keys: ["inbound.view", "inbound.edit"] },
  { title: "Engine", keys: ["tools.view", "playbook.edit"] },
  { title: "Admin", keys: ["team.manage", "settings.manage"] },
];

/** The groups with their labels, plus any permission not in a group yet (so none is ever hidden). */
function permGroups() {
  const grouped = new Set<string>(PERM_GROUPS.flatMap((g) => g.keys));
  const rest = PERMISSIONS.filter((p) => !grouped.has(p.key));
  return [
    ...PERM_GROUPS.map((g) => ({ title: g.title, items: g.keys.map((k) => ({ key: k, label: PERMISSIONS.find((p) => p.key === k)?.label ?? k })) })),
    ...(rest.length ? [{ title: "Other", items: rest.map((p) => ({ key: p.key, label: p.label })) }] : []),
  ];
}

/** One grid for the header and every row (stacked on phones). */
const ROW = "md:grid md:grid-cols-[minmax(220px,1.3fr)_96px_minmax(200px,1.3fr)_minmax(150px,1fr)_184px] md:items-center md:gap-4";

/** What a set of member ticks adds up to, in a few words. */
function memberSummary(perms: Set<string>): string {
  const n = ALL_PERMISSIONS.filter((p) => perms.has(p)).length;
  if (n === ALL_PERMISSIONS.length) return "Everything";
  if (n === DEFAULT_MEMBER_PERMISSIONS.length && DEFAULT_MEMBER_PERMISSIONS.every((p) => perms.has(p))) return "Everything except Team and Settings";
  if (n === 0) return "Nothing yet: tick what members can do";
  return `${n} of ${ALL_PERMISSIONS.length} things (ticked below)`;
}

export default async function TeamPage() {
  const me = await requirePermission("team.manage");

  let users: typeof schema.users.$inferSelect[] = [];
  let sessionCounts: { userId: number; n: number; lastSeen: Date | null }[] = [];
  let memberPerms: string[] = [];
  let permsMeta: { updatedBy: string | null; updatedAt: Date } | null = null;

  try {
    const db = await getDb();
    const results = await Promise.all([
      db.select().from(schema.users).orderBy(asc(schema.users.createdAt), asc(schema.users.id)),
      db
        .select({ userId: schema.sessions.userId, n: sql<number>`count(*)::int`, lastSeen: sql<Date>`max(${schema.sessions.lastSeenAt})`.mapWith(schema.sessions.lastSeenAt) })
        .from(schema.sessions)
        .where(gt(schema.sessions.expiresAt, new Date()))
        .groupBy(schema.sessions.userId),
      getSetting("rbac.memberPermissions"),
      db.select({ updatedBy: schema.settings.updatedBy, updatedAt: schema.settings.updatedAt }).from(schema.settings).where(eq(schema.settings.key, "rbac.memberPermissions")),
    ]);
    users = results[0];
    sessionCounts = results[1];
    memberPerms = results[2];
    permsMeta = results[3][0] ?? null;
  } catch (error) {
    console.error("TeamPage database error:", error);
  }

  const ticked = new Set<string>(memberPerms);
  const nameOf = (email: string | null) => (email ? users.find((u) => u.email === email)?.name || email.split("@")[0] : "");
  const members = users.filter((u) => u.role !== "admin" && u.active);
  const admins = users.filter((u) => u.role === "admin" && u.active);
  const summary = memberSummary(ticked);

  return (
    <div>
      <PageHeader
        title="Team"
        description="Who can sign in to the GTM engine and what each person can do."
        actions={
          <ActionModal
            label="Add person"
            icon={<Plus size={16} aria-hidden />}
            title="Add a person"
            description={`No email is sent. They sign in at ${env.appUrl}/login with this email and get a one-time link.`}
            action={addPerson}
            submitLabel="Add person"
            pendingText="Adding…"
            variant="primary"
            size="md"
            stayOnSuccess
          >
            <Field label="Email" htmlFor="np-email">
              <Input id="np-email" name="email" type="email" required maxLength={200} placeholder="name@example.com" autoFocus />
            </Field>
            <Field label="Name" htmlFor="np-name">
              <Input id="np-name" name="name" maxLength={120} placeholder="First name is enough" />
            </Field>
            <Field label="Role" hint={ROLE_HINT}>
              <ChoiceChips name="role" options={ROLES} defaultValue="member" />
            </Field>
          </ActionModal>
        }
      />

      <Card className="overflow-hidden">
        <CardHeader
          title="People"
          description={`${admins.length} ${admins.length === 1 ? "admin" : "admins"}, ${members.length} ${members.length === 1 ? "member" : "members"}. Everyone signs in with a link emailed to them, no passwords.`}
        />
        <div className={`${ROW} hidden border-y border-line bg-cream/50 px-5 py-2.5 text-[12.5px] font-medium text-muted`}>
          <span>Person</span>
          <span>Role</span>
          <span>Can do</span>
          <span>Last active</span>
          <span className="sr-only">Actions</span>
        </div>
        <ul className="border-t border-line md:border-t-0">
          {users.map((u) => {
            const s = sessionCounts.find((r) => r.userId === u.id);
            const isMe = u.id === me.id;
            const alwaysAdmin = env.adminEmails.includes(u.email);
            const label = u.name || u.email;
            const lastActive = s?.lastSeen ?? u.lastLoginAt;
            const canDo = !u.active ? "Can't sign in" : u.role === "admin" ? "Everything" : summary;
            return (
              <li key={u.id} className={`${ROW} border-b border-line/70 px-5 py-3.5 last:border-0`}>
                <div className="flex min-w-0 items-start justify-between gap-3">
                  <div className="min-w-0">
                    <p className="font-semibold text-ink">
                      {u.name || <span className="font-normal text-muted">No name</span>}
                      {isMe ? <span className="font-normal text-muted"> (you)</span> : null}
                    </p>
                    <p className="break-all text-[13px] text-ink-2">{u.email}</p>
                  </div>
                  <div className="shrink-0 md:hidden">
                    <RoleBadges role={u.role} active={u.active} />
                  </div>
                </div>
                <div className="hidden md:block">
                  <RoleBadges role={u.role} active={u.active} />
                </div>
                <p className="mt-1.5 text-[13.5px] text-ink-2 md:mt-0">
                  <span className="text-muted md:hidden">Can do: </span>
                  {canDo}
                </p>
                <p className="mt-0.5 text-[13.5px] text-ink-2 md:mt-0">
                  <span className="text-muted md:hidden">Last active: </span>
                  {lastActive ? fmtAgo(lastActive) : <span className="text-muted">Never signed in</span>}
                  {s ? <span className="block text-[12px] text-muted max-md:inline">{` on ${s.n} ${s.n === 1 ? "device" : "devices"}`}</span> : null}
                </p>
                <div className="mt-2 flex flex-row-reverse items-center justify-end gap-1 md:mt-0 md:flex-row md:justify-end">
                  {s ? (
                    <ActionModal
                      label="Sign out"
                      icon={<LogOut size={14} aria-hidden />}
                      title={isMe ? "Sign yourself out everywhere?" : `Sign ${label} out everywhere?`}
                      description={
                        isMe
                          ? `This ends your ${s.n} ${s.n === 1 ? "session" : "sessions"}, this one too. You'll need a new sign-in link.`
                          : `This ends their ${s.n} ${s.n === 1 ? "session" : "sessions"}. They can still sign in again with a new link.`
                      }
                      action={signOutEverywhere}
                      variant="ghost"
                      ariaLabel={`Sign ${label} out everywhere`}
                      submitLabel="Sign out everywhere"
                      pendingText="Signing out…"
                      submitVariant="danger"
                    >
                      <input type="hidden" name="id" value={u.id} />
                    </ActionModal>
                  ) : null}
                  <ActionModal
                    label="Edit"
                    title={`Edit ${label}`}
                    description={`Added ${fmtDate(u.createdAt)}. ${u.lastLoginAt ? `Last signed in ${fmtAgo(u.lastLoginAt)}.` : "Hasn't signed in yet."}`}
                    action={updatePerson}
                    variant="ghost"
                    ariaLabel={`Edit ${label}`}
                    className="max-md:-ml-3"
                  >
                    <input type="hidden" name="id" value={u.id} />
                    <Field label="Name" htmlFor={`un-${u.id}`}>
                      <Input id={`un-${u.id}`} name="name" maxLength={120} defaultValue={u.name} />
                    </Field>
                    <Field label="Role" hint={alwaysAdmin ? "Listed as an admin in Vercel (ADMIN_EMAILS), so they become an admin again whenever they sign in." : ROLE_HINT}>
                      <ChoiceChips name="role" options={ROLES} defaultValue={u.role} />
                    </Field>
                    <Field label="Sends outreach from" htmlFor={`us-${u.id}`} hint={`Their own @${sendingDomain()} address. Emails they send go from it, signed with their name. Empty: the default sender.`}>
                      <Input id={`us-${u.id}`} name="sendFrom" type="email" maxLength={200} defaultValue={u.sendFrom} placeholder={`name@${sendingDomain()}`} />
                    </Field>
                    <Field label="Title in the sign-off" htmlFor={`ut-${u.id}`} hint={`The line under their name. Empty: ${business.sender.title}.`}>
                      <Input id={`ut-${u.id}`} name="title" maxLength={60} defaultValue={u.title} placeholder={business.sender.title} />
                    </Field>
                    <Field label="Booking link" htmlFor={`uk-${u.id}`} hint="Their own booking link (Cal.com or similar), used instead of the default one in emails they send.">
                      <Input id={`uk-${u.id}`} name="bookingUrl" type="url" maxLength={300} defaultValue={u.bookingUrl} placeholder="https://example.com/book/…" />
                    </Field>
                    <div>
                      <Checkbox name="active" defaultChecked={u.active} disabled={isMe} label={isMe ? "Can sign in (you can't switch yourself off)" : "Can sign in"} />
                      {isMe ? <input type="hidden" name="active" value="on" /> : <p className="text-[12.5px] text-muted">Untick to switch them off. They&apos;re signed out at once and can&apos;t sign in again.</p>}
                    </div>
                  </ActionModal>
                </div>
              </li>
            );
          })}
        </ul>
      </Card>

      <Card id="members" className="mt-5 scroll-mt-20 lg:scroll-mt-6">
        <CardHeader
          title="What members can do"
          description={
            <>
              {members.length ? `Applies to ${members.map((m) => m.name || m.email).join(", ")}. ` : "No members yet. "}
              Admins always have everything.
              {permsMeta?.updatedBy ? ` Last changed ${fmtDateTime(permsMeta.updatedAt)} by ${nameOf(permsMeta.updatedBy)}.` : ""}
            </>
          }
        />
        <CardBody>
          {!members.length && users.length > 1 ? (
            <Notice className="mb-4">Everyone on the team is an admin right now, so these ticks don&apos;t change anything yet.</Notice>
          ) : null}
          <MemberPermsForm
            groups={permGroups()}
            initial={[...ticked]}
            presets={{ all: [...ALL_PERMISSIONS], usual: [...DEFAULT_MEMBER_PERMISSIONS] }}
            action={saveMemberPermissions}
          />
        </CardBody>
      </Card>
    </div>
  );
}

function RoleBadges({ role, active }: { role: string; active: boolean }) {
  return (
    <div className="flex flex-wrap items-center gap-1.5">
      <Badge tone={role === "admin" ? "ink" : "plain"}>{role === "admin" ? "Admin" : "Member"}</Badge>
      {!active ? <Badge tone="bad">Switched off</Badge> : null}
    </div>
  );
}
