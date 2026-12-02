import { and, eq } from "drizzle-orm";
import { getDb, schema } from "@/db";
import { requireUser } from "@/lib/auth";
import { PERMISSIONS } from "@/lib/rbac";
import { NAV } from "@/components/shell/nav";
import { ButtonLink, Card, CardBody, PageHeader } from "@/components/ui";
import { one } from "@/components/brief/text";

export const metadata = { title: "No access" };

/**
 * Where requirePermission sends someone who lacks a permission: says which one,
 * who can give it, and links to the first page they can open.
 */
export default async function NoAccess({ searchParams }: PageProps<"/no-access">) {
  const user = await requireUser();
  const need = one((await searchParams).need);
  const label = PERMISSIONS.find((p) => p.key === need)?.label;
  const db = await getDb();
  const admins = await db
    .select({ name: schema.users.name, email: schema.users.email })
    .from(schema.users)
    .where(and(eq(schema.users.role, "admin"), eq(schema.users.active, true)));
  const adminNames = [...new Set(admins.map((a) => a.name || a.email))];
  const home = NAV.flatMap((g) => g.items).find((i) => user.permissions.has(i.perm));

  return (
    <div className="max-w-[640px]">
      <PageHeader title="You don't have access to this page" description="Nothing is broken: your account just doesn't include it yet." />
      <Card>
        <CardBody className="space-y-4 pt-5">
          <p className="text-[14px] text-ink-2">
            {label ? (
              <>
                It needs <span className="font-semibold text-ink">{label}</span>.{" "}
              </>
            ) : null}
            {adminNames.length ? (
              <>
                Ask {adminNames.length === 1 ? adminNames[0] : `${adminNames.slice(0, -1).join(", ")} or ${adminNames[adminNames.length - 1]}`} to tick it for members on the
                Team page.
              </>
            ) : (
              "Ask an admin to tick it for members on the Team page."
            )}
          </p>
          {home ? (
            <ButtonLink href={home.href}>
              Go to {home.label === "Dashboard" ? "the dashboard" : home.label}
            </ButtonLink>
          ) : (
            <p className="text-[13.5px] text-muted">Your account can&apos;t open any page yet.</p>
          )}
        </CardBody>
      </Card>
    </div>
  );
}
