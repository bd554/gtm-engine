import { redirect } from "next/navigation";
import { and, eq, ne, notInArray, sql } from "drizzle-orm";
import { getDb, schema } from "@/db";
import { endSession, requireUser, AUTH_ENABLED } from "@/lib/auth";
import { Sidebar } from "@/components/shell/sidebar";
import { Toaster } from "@/components/ui";
import { NAV } from "@/components/shell/nav";
import { dmsWaitingCount } from "@/lib/reach-out";
import { GROW_TRACK, OUT_OF_FUNNEL } from "@/lib/vocab";
import { safeSidebarBadges } from "@/lib/db-safe";

export const dynamic = "force-dynamic";

async function logout() {
  "use server";
  await endSession();
  if (AUTH_ENABLED) {
    redirect("/login");
  }
  redirect("/");
}

/**
 * Small counts shown next to sidebar items.
 * Leads = open leads, the same number as the Leads tab, so the
 * sidebar and the page never disagree.
 */
async function sidebarBadges(): Promise<Record<string, number>> {
  // In auth-disabled mode, use safe queries that return 0 when DB tables don't exist
  if (!AUTH_ENABLED) {
    return safeSidebarBadges();
  }
  try {
    const db = await getDb();
    const [[{ newLeads }], [{ drafts }], dms] = await Promise.all([
      db
        .select({ newLeads: sql<number>`count(*)::int` })
        .from(schema.leads)
        .where(and(eq(schema.leads.side, "client"), eq(schema.leads.archived, false), notInArray(schema.leads.status, [...OUT_OF_FUNNEL]), ne(schema.leads.track, GROW_TRACK))),
      db.select({ drafts: sql<number>`count(*)::int` }).from(schema.outbox).where(eq(schema.outbox.status, "Drafted")),
      dmsWaitingCount(),
    ]);
    return { newLeads, reachOut: drafts + dms };
  } catch (error) {
    // If database tables don't exist, return 0 counts
    console.error("sidebarBadges() database error:", error);
    return { newLeads: 0, reachOut: 0 };
  }
}

export default async function AppLayout({ children }: LayoutProps<"/">) {
  const user = await requireUser();

  const groups = NAV.map((g) => ({ ...g, items: g.items.filter((i) => user.permissions.has(i.perm)) })).filter((g) => g.items.length);
  const badges = await sidebarBadges();

  return (
    <div className="min-h-screen">
      <Sidebar groups={groups} badges={badges} user={{ name: user.name, email: user.email, role: user.role }} logout={logout} />
      {/* Phones: room at the bottom for the tab bar. */}
      <main className="pb-[calc(3.5rem+env(safe-area-inset-bottom))] lg:pb-0 lg:pl-[232px]">
        {/* Full width, left-aligned: data pages use the whole screen. Reading pages set their own max width. */}
        <div className="w-full px-4 py-6 sm:px-6 lg:px-8 lg:py-7">{children}</div>
      </main>
      <Toaster />
    </div>
  );
}
