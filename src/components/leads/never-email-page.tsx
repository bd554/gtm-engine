/** /leads/never-email: people, websites and companies we never email (moved from the old /contacted page). */
import Link from "next/link";
import { desc } from "drizzle-orm";
import { ChevronLeft } from "lucide-react";
import { getDb, schema } from "@/db";
import { can, type CurrentUser } from "@/lib/auth";
import { fmtDate } from "@/lib/dates";
import { Card, EmptyState, PageHeader, StatusPill, SubmitButton, Table, TD, TH, THead, TR, buttonClass } from "@/components/ui";
import { removeSuppression } from "./contacted-actions";
import { AddNeverEmailButton } from "./never-email-modal";

const KIND_LABEL: Record<string, string> = { email: "Email", domain: "Website", company: "Company" };

export async function NeverEmailPage({ user }: { user: CurrentUser }) {
  const canEdit = can(user, "leads.edit");
  const canRemove = canEdit && user.role === "admin";
  const db = await getDb();
  const rows = await db.select().from(schema.suppression).orderBy(desc(schema.suppression.createdAt));

  return (
    <>
      <Link href="/leads" className="mb-3 inline-flex items-center gap-1 text-[13px] text-muted hover:text-ink">
        <ChevronLeft size={15} aria-hidden />
        Leads
      </Link>
      <PageHeader
        title="Never email"
        description="People who opted out, bounced or asked us to stop. Reach out won't send to them and Claude won't add them as leads."
        actions={canEdit ? <AddNeverEmailButton /> : undefined}
      />
      <Card className="overflow-hidden">
        {rows.length ? (
          <Table>
            <THead>
              <tr>
                <TH>Who</TH>
                <TH>Blocked by</TH>
                <TH>Why</TH>
                <TH>Note</TH>
                <TH>Added</TH>
                {canRemove ? <TH aria-label="Remove" /> : null}
              </tr>
            </THead>
            <tbody>
              {rows.map((b) => (
                <TR key={b.id}>
                  <TD className="font-medium whitespace-nowrap text-ink">{b.value}</TD>
                  <TD>{KIND_LABEL[b.kind] ?? b.kind}</TD>
                  <TD>
                    <StatusPill status={b.reason} />
                  </TD>
                  <TD className="min-w-[160px] text-[13px] text-ink-2">{b.note || <span className="text-muted">–</span>}</TD>
                  <TD className="whitespace-nowrap text-muted">{fmtDate(b.createdAt)}</TD>
                  {canRemove ? (
                    <TD className="text-right">
                      <details className="group inline-block text-left">
                        <summary className={buttonClass("ghost", "sm", "cursor-pointer list-none [&::-webkit-details-marker]:hidden")}>Remove</summary>
                        <form action={removeSuppression} className="mt-1.5 flex items-center gap-1.5">
                          <input type="hidden" name="id" value={b.id} />
                          <span className="text-[12.5px] text-ink-2">Allow emails again?</span>
                          <SubmitButton size="sm" variant="danger" pendingText="Removing…">
                            Yes, remove
                          </SubmitButton>
                        </form>
                      </details>
                    </TD>
                  ) : null}
                </TR>
              ))}
            </tbody>
          </Table>
        ) : (
          <EmptyState title="Nobody on the list">Opt-outs and bounces marked in Reach out are added here by themselves.</EmptyState>
        )}
      </Card>
      {canEdit && !canRemove && rows.length ? <p className="mt-3 text-[12.5px] text-muted">Only an admin can take someone off this list.</p> : null}
    </>
  );
}
