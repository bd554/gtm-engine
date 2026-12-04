import { eq, sql } from "drizzle-orm";
import { getDb, schema } from "@/db";
import { can, requirePermission } from "@/lib/auth";
import { dmsWaitingCount } from "@/lib/reach-out";
import { Notice, PageHeader, Segmented } from "@/components/ui";
import { DmsTab } from "@/components/outbound/dms-tab";
import { EmailTab } from "@/components/outbound/email-tab";
import { LiveRefresh } from "@/components/outbound/live-refresh";
import { param } from "@/components/outbound/links";
import { SentTab } from "@/components/outbound/sent-tab";

export const metadata = { title: "Reach out" };

type Tab = "email" | "dms" | "sent";

const NOTICES: Record<string, { tone: "ok" | "warn"; text: string }> = {
  followup: { tone: "ok", text: "Follow-up drafted. Replace the placeholder line with your own words, then send it." },
  "followup-exists": { tone: "warn", text: "An email to this person is already waiting. Edit this one instead." },
  "followup-none": { tone: "warn", text: "Both follow-ups have already gone to this person." },
  "followup-stop": { tone: "warn", text: "No follow-up: this person already replied, opted out or bounced." },
  replied: { tone: "ok", text: "Marked as replied. The lead moved to Replied." },
  optedout: { tone: "ok", text: "Marked as opted out. The address is on the never-email list and the lead is Lost." },
  bounced: { tone: "ok", text: "Marked as bounced. The address is on the never-email list." },
};

/** Back from "Connect Gmail" (/api/google/callback). */
const GMAIL_NOTICES: Record<string, { tone: "ok" | "warn"; text: string }> = {
  connected: { tone: "ok", text: "Gmail connected. Open in Gmail now writes the draft straight into your Gmail, and sent emails are marked by themselves." },
  cancelled: { tone: "warn", text: "Gmail wasn't connected: the Google page was closed or cancelled." },
  expired: { tone: "warn", text: "That took too long or came from another tab. Click Connect Gmail again." },
  failed: { tone: "warn", text: "Google didn't finish connecting. Click Connect Gmail again." },
  "missing-permission": { tone: "warn", text: "Both Gmail boxes need a tick on Google's page (write drafts, and see email details). Click Connect Gmail again and allow both." },
  "not-set-up": { tone: "warn", text: "Connect Gmail isn't switched on yet: the two Google keys need to be added in Vercel first." },
  "no-permission": { tone: "warn", text: "You can't send emails, so there's no Gmail to connect. Ask an admin." },
};

function positiveId(v: string): number | null {
  const n = Number(v);
  return Number.isInteger(n) && n > 0 && n < 2_147_483_647 ? n : null;
}

export default async function ReachOutPage({ searchParams }: PageProps<"/reach-out">) {
  const user = await requirePermission("outbox.view");
  const canSend = can(user, "outbox.send");
  const canSeeLeads = can(user, "leads.view");
  const canEdit = can(user, "leads.edit");
  const sp = await searchParams;
  const asked = param(sp.tab);
  const tab: Tab = asked === "dms" && canSeeLeads ? "dms" : asked === "sent" ? "sent" : "email";
  const gmailResult = param(sp.gmail);
  const fixed =
    gmailResult === "wrong-account"
      ? { tone: "warn" as const, text: `That was ${param(sp.account) || "another Google account"}. Connect the Gmail you send from (your work address): pick it on Google's page.` }
      : (GMAIL_NOTICES[gmailResult] ?? NOTICES[param(sp.notice)]);

  let drafts = 0;
  let dms = 0;

  try {
    const db = await getDb();
    const results = await Promise.all([
      db.select({ drafts: sql<number>`count(*)::int` }).from(schema.outbox).where(eq(schema.outbox.status, "Drafted")),
      canSeeLeads ? dmsWaitingCount() : Promise.resolve(0),
    ]);
    drafts = results[0][0]?.drafts ?? 0;
    dms = results[1];
  } catch (error) {
    console.error("ReachOutPage database error:", error);
  }

  const items = [
    { key: "email", label: "Email", href: "/reach-out", count: drafts },
    ...(canSeeLeads ? [{ key: "dms", label: "DMs & replies", href: "/reach-out?tab=dms", count: dms }] : []),
    { key: "sent", label: "Sent", href: "/reach-out?tab=sent" },
  ];
  const switcher = <Segmented items={items} active={tab} label="Reach out" />;
  const notice = fixed ? (
    <Notice tone={fixed.tone} className="mb-4">
      {fixed.text}
    </Notice>
  ) : null;

  return (
    <>
      <PageHeader title="Reach out" description="Emails wait here for your OK. DMs and replies on posts you send yourself, then press Done." />
      {tab === "email" ? (
        <EmailTab
          me={user.email}
          canSend={canSend}
          draftId={positiveId(param(sp.draft))}
          skipped={param(sp.view) === "skipped"}
          sentId={positiveId(param(sp.sent))}
          switcher={switcher}
          notice={notice}
        />
      ) : (
        <>
          {/* The Email tab keeps itself fresh (it knows when a draft has unsaved edits). */}
          <LiveRefresh />
          {tab === "dms" ? (
            <DmsTab
              me={user.email}
              canEdit={canEdit}
              all={param(sp.all) === "1"}
              switcher={switcher}
              notice={notice}
              done={{ kind: param(sp.notice), leadId: positiveId(param(sp.lead)) }}
            />
          ) : (
            <SentTab q={param(sp.q).slice(0, 100)} me={user.email} canSend={canSend} canEdit={canEdit} canSeeLeads={canSeeLeads} switcher={switcher} notice={notice} />
          )}
        </>
      )}
    </>
  );
}
