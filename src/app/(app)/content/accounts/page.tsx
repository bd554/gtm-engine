import { ArrowLeft } from "lucide-react";
import { Badge, ButtonLink, Card, EmptyState, ExtLink, PageHeader } from "@/components/ui";
import { AddAccountButton, EditAccountButton } from "@/components/content/add-account-button";
import { PlatformMark } from "@/components/content/bits";
import { business } from "@/config/business";
import { can, requirePermission } from "@/lib/auth";
import { getAccounts, latestFollowers } from "@/lib/content-metrics";
import { fmtDate } from "@/lib/dates";
import { fmtNum } from "@/lib/format";
import { accountsFor } from "@/lib/owners";
import type { SocialAccount } from "@/db/schema";

export const metadata = { title: "Accounts" };

/** One grid for the header and every row, so the columns line up; phones get two lines per account. */
const ROW = "grid grid-cols-[18px_minmax(0,1fr)_auto] items-center gap-x-3 px-5 md:grid-cols-[18px_minmax(0,1.4fr)_minmax(0,1fr)_90px_110px_72px]";

export default async function AccountsPage() {
  const user = await requirePermission("inbound.view");
  const canEdit = can(user, "inbound.edit");
  let all: SocialAccount[] = [];
  let followers: Map<number, { followers: number; week: string }> = new Map();
  try {
    const [allResult, followersResult] = await Promise.all([getAccounts(), latestFollowers()]);
    all = allResult;
    followers = followersResult;
  } catch (error) {
    console.error("AccountsPage database error:", error);
  }
  // Your own accounts, then the company's: never a teammate's.
  const accounts = accountsFor(all, user);

  return (
    <>
      <PageHeader
        title="Accounts"
        description={`Your accounts and ${business.company.name}'s. Followers come from the weekly review; posting stays manual.`}
        actions={
          <>
            <ButtonLink href="/content" variant="outline">
              <ArrowLeft className="h-4 w-4" aria-hidden /> Calendar
            </ButtonLink>
            {canEdit ? <AddAccountButton /> : null}
          </>
        }
      />

      {!accounts.length ? (
        <Card>
          <EmptyState title="No accounts yet">They&apos;re added for you when you plan a post, or add one here.</EmptyState>
        </Card>
      ) : (
        <Card className="overflow-hidden">
          <div className={`${ROW} hidden border-b border-line bg-cream/50 py-2.5 text-[12.5px] font-medium text-muted md:grid`}>
            <span aria-hidden />
            <span>Account</span>
            <span>Handle</span>
            <span>Profile</span>
            <span className="text-right">Followers</span>
            <span aria-hidden />
          </div>
          <ul>
            {accounts.map((a) => {
              const f = followers.get(a.id);
              const handle = a.handle ? `@${a.handle}` : "";
              const count = f ? fmtNum(f.followers) : "";
              return (
                <li key={a.id} className={`${ROW} min-h-[56px] border-b border-line/70 py-2.5 last:border-0`}>
                  <PlatformMark platform={a.platform} />
                  <div className="min-w-0">
                    <p className="flex flex-wrap items-center gap-x-2 gap-y-1 text-[14px] font-medium text-ink">
                      {a.label}
                      {a.active ? null : <Badge tone="idle">Not in use</Badge>}
                    </p>
                    {/* Phones: the details under the name. */}
                    <p className="flex flex-wrap items-center gap-x-3 text-[13px] text-muted md:hidden">
                      <span className="truncate">{handle || "No handle yet"}</span>
                      {count ? <span>{count} followers</span> : null}
                      {a.url ? (
                        <ExtLink href={a.url} className="inline-flex min-h-7 items-center">
                          Profile
                        </ExtLink>
                      ) : null}
                    </p>
                  </div>
                  <span className="hidden truncate text-[13.5px] text-ink-2 md:block">{handle || <span className="text-muted">–</span>}</span>
                  <span className="hidden text-[13.5px] md:block">{a.url ? <ExtLink href={a.url}>Open</ExtLink> : <span className="text-muted">–</span>}</span>
                  <span className="hidden text-right text-[13.5px] tabular-nums md:block" title={f ? `Week of ${fmtDate(f.week)}` : undefined}>
                    {count || <span className="text-muted">–</span>}
                  </span>
                  <span className="justify-self-end">
                    {canEdit ? <EditAccountButton account={{ id: a.id, label: a.label, handle: a.handle, url: a.url, active: a.active }} /> : null}
                  </span>
                </li>
              );
            })}
          </ul>
        </Card>
      )}
    </>
  );
}
