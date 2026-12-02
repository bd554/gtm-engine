/**
 * GET /api/agent/report?days=14 — a read-only summary of what every lead tool
 * produced, for reviewing and tuning the tools:
 * - signals by source and query, what became of them, and why some were rejected;
 * - leads by source and score, and how far each got (email, contacted, won);
 * - which tool found the emails;
 * - credits each tool used, the scheduled runs, emails drafted and sent, and
 *   the morning briefs' own counts.
 * It changes nothing. Auth: Bearer INGEST_API_KEY.
 */
import { NextResponse } from "next/server";
import { and, asc, desc, eq, gte, ne, sql } from "drizzle-orm";
import { getDb, schema } from "@/db";
import { checkIngestKey } from "@/lib/api-auth";
import { addDays, istDayStart, todayIST, TZ } from "@/lib/dates";

/** The team's time zone as a SQL literal, for grouping timestamps by local day. */
const TZ_SQL = sql.raw(`'${TZ.replace(/'/g, "")}'`);

export const dynamic = "force-dynamic";

const WON = sql.raw(`('Won', 'Onboarded', 'First deal')`);

export async function GET(req: Request) {
  const denied = checkIngestKey(req);
  if (denied) return denied;

  const days = Math.max(1, Math.min(90, Number(new URL(req.url).searchParams.get("days")) || 14));
  const db = await getDb();
  const today = todayIST();
  const from = addDays(today, -(days - 1));
  const since = istDayStart(from);
  const { signals: sg, leads: ld, toolUsage: tu, jobRuns: jr, outbox: ob, contacted: ct, briefs: br } = schema;

  const count = sql<number>`count(*)::int`;
  const scoreCols = {
    hot: sql<number>`(count(*) filter (where ${ld.score} >= 6))::int`,
    strong: sql<number>`(count(*) filter (where ${ld.score} = 5))::int`,
    good: sql<number>`(count(*) filter (where ${ld.score} = 4))::int`,
    weak: sql<number>`(count(*) filter (where ${ld.score} <= 3))::int`,
    // Scoring v2 tiers.
    tierHot: sql<number>`(count(*) filter (where ${ld.tier} = 'Hot'))::int`,
    tierWarm: sql<number>`(count(*) filter (where ${ld.tier} = 'Warm'))::int`,
    tierGrow: sql<number>`(count(*) filter (where ${ld.tier} = 'Grow'))::int`,
    tierPark: sql<number>`(count(*) filter (where ${ld.tier} = 'Park'))::int`,
  };
  const leadCols = {
    source: ld.source,
    side: ld.side,
    track: ld.track,
    addedBy: ld.addedBy,
    leads: count,
    ...scoreCols,
    withEmail: sql<number>`(count(*) filter (where ${ld.email} <> ''))::int`,
    contacted: sql<number>`(count(*) filter (where ${ld.contactedOn} is not null))::int`,
    replied: sql<number>`(count(*) filter (where ${ld.status} in ('Replied', 'Call booked', 'Call done')))::int`,
    won: sql<number>`(count(*) filter (where ${ld.status} in ${WON}))::int`,
    lost: sql<number>`(count(*) filter (where ${ld.status} = 'Lost'))::int`,
  };
  const runDay = sql<string>`to_char(${jr.startedAt} at time zone ${TZ_SQL}, 'YYYY-MM-DD')`;
  const runBy = sql<string>`coalesce(${jr.stats}->>'by', '')`;
  const statSum = (key: string) => sql<number>`coalesce(sum((${jr.stats}->>${sql.raw(`'${key}'`)})::numeric), 0)::int`;

  const [
    signalRows,
    signalLeadRows,
    rejectedRows,
    leadsWindow,
    leadsAllTime,
    leadStatus,
    emailFinders,
    possibleDuplicates,
    toolRows,
    runRows,
    outboxRows,
    contactedRows,
    briefRows,
  ] = await Promise.all([
    db
      .select({
        source: sg.source,
        platform: sg.platform,
        query: sg.query,
        status: sg.status,
        n: count,
        avgSourceScore: sql<number | null>`round(avg(${sg.sourceScore})::numeric, 2)::float`,
      })
      .from(sg)
      .where(gte(sg.createdAt, since))
      .groupBy(sg.source, sg.platform, sg.query, sg.status)
      .orderBy(asc(sg.source), asc(sg.query)),
    db
      .select({ source: sg.source, query: sg.query, leads: count, ...scoreCols })
      .from(sg)
      .innerJoin(ld, eq(ld.id, sg.leadId))
      .where(gte(sg.createdAt, since))
      .groupBy(sg.source, sg.query),
    db
      .select({ source: sg.source, query: sg.query, verdict: sg.verdict })
      .from(sg)
      .where(and(eq(sg.status, "rejected"), gte(sg.createdAt, since)))
      .orderBy(desc(sg.createdAt))
      .limit(800),
    db.select(leadCols).from(ld).where(gte(ld.createdAt, since)).groupBy(ld.source, ld.side, ld.track, ld.addedBy),
    db.select(leadCols).from(ld).groupBy(ld.source, ld.side, ld.track, ld.addedBy),
    db
      .select({ side: ld.side, status: ld.status, n: count })
      .from(ld)
      .where(eq(ld.archived, false))
      .groupBy(ld.side, ld.status),
    db
      .select({ emailSource: ld.emailSource, emailStatus: ld.emailStatus, n: count })
      .from(ld)
      .where(ne(ld.email, ""))
      .groupBy(ld.emailSource, ld.emailStatus),
    db
      .select({
        name: sql<string>`lower(trim(${ld.name}))`,
        n: count,
        companies: sql<string>`string_agg(distinct ${ld.company}, ' | ')`,
        ids: sql<string>`string_agg(${ld.id}::text, ',')`,
      })
      .from(ld)
      .where(and(ne(ld.name, ""), eq(ld.archived, false)))
      .groupBy(sql`lower(trim(${ld.name}))`)
      .having(sql`count(*) > 1`)
      .limit(30),
    db
      .select({ date: tu.date, tool: tu.tool, used: tu.used, balanceAfter: tu.balanceAfter, notes: tu.notes, by: tu.createdBy })
      .from(tu)
      .where(gte(tu.date, from))
      .orderBy(asc(tu.date), asc(tu.tool))
      .limit(400),
    db
      .select({
        day: runDay,
        job: jr.job,
        status: jr.status,
        by: runBy,
        runs: count,
        fetched: statSum("fetched"),
        inserted: statSum("inserted"),
        curated: statSum("curated"),
        leads: statSum("leads"),
        rejected: statSum("rejected"),
        errors: statSum("errors"),
      })
      .from(jr)
      .where(gte(jr.startedAt, since))
      .groupBy(runDay, jr.job, jr.status, runBy)
      .orderBy(asc(runDay)),
    db
      .select({ type: ob.type, status: ob.status, n: count })
      .from(ob)
      .where(gte(ob.draftedOn, from))
      .groupBy(ob.type, ob.status),
    db
      .select({ side: ct.side, channel: ct.channel, outcome: ct.outcome, n: count })
      .from(ct)
      .where(gte(ct.contactedOn, from))
      .groupBy(ct.side, ct.channel, ct.outcome),
    db
      .select({
        date: br.date,
        leads: sql<unknown>`${br.content}->'leads'`,
        skipped: sql<unknown>`${br.content}->'skipped'`,
      })
      .from(br)
      .where(gte(br.date, from))
      .orderBy(asc(br.date)),
  ]);

  // ?detail=1: day-by-day numbers and the full rejected list, for
  // checking whether the post check drops too much and why days differ.
  let detail: Record<string, unknown> | undefined;
  if (new URL(req.url).searchParams.get("detail") === "1") {
    const sgDay = sql<string>`to_char(${sg.createdAt} at time zone ${TZ_SQL}, 'YYYY-MM-DD')`;
    const ldDay = sql<string>`to_char(${ld.createdAt} at time zone ${TZ_SQL}, 'YYYY-MM-DD')`;
    const [signalsByDay, leadsByDay, rejected, leadList, drafts, edits] = await Promise.all([
      db
        .select({
          day: sgDay,
          source: sg.source,
          status: sg.status,
          n: count,
          postedOver2DaysBefore: sql<number>`(count(*) filter (where ${sg.postedAt} < ${sg.createdAt} - interval '2 days'))::int`,
        })
        .from(sg)
        .where(gte(sg.createdAt, since))
        .groupBy(sgDay, sg.source, sg.status)
        .orderBy(asc(sgDay)),
      db
        .select({ day: ldDay, source: ld.source, addedBy: ld.addedBy, n: count, ...scoreCols })
        .from(ld)
        .where(gte(ld.createdAt, since))
        .groupBy(ldDay, ld.source, ld.addedBy)
        .orderBy(asc(ldDay)),
      db
        .select({
          id: sg.id,
          day: sgDay,
          source: sg.source,
          platform: sg.platform,
          postedAt: sg.postedAt,
          author: sg.author,
          text: sql<string>`left(${sg.text}, 400)`,
          verdict: sql<string>`left(${sg.verdict}, 300)`,
        })
        .from(sg)
        .where(and(eq(sg.status, "rejected"), gte(sg.createdAt, since)))
        .orderBy(asc(sg.createdAt))
        .limit(1000),
      db
        .select({
          id: ld.id,
          day: ldDay,
          source: ld.source,
          addedBy: ld.addedBy,
          score: ld.score,
          status: ld.status,
          company: ld.company,
          signalType: ld.signalType,
          track: ld.track,
          domain: ld.domain,
          email: sql<boolean>`${ld.email} <> ''`,
        })
        .from(ld)
        .where(gte(ld.createdAt, since))
        .orderBy(asc(ld.createdAt)),
      db
        .select({
          id: ob.id,
          draftedOn: ob.draftedOn,
          type: ob.type,
          status: ob.status,
          company: ob.company,
          subject: ob.subject,
          body: ob.body,
        })
        .from(ob)
        .where(gte(ob.draftedOn, from))
        .orderBy(asc(ob.id)),
      db
        .select({
          leadId: schema.leadEvents.leadId,
          type: schema.leadEvents.type,
          fromStatus: schema.leadEvents.fromStatus,
          toStatus: schema.leadEvents.toStatus,
          body: sql<string>`left(${schema.leadEvents.body}, 200)`,
          actor: schema.leadEvents.actor,
          at: schema.leadEvents.createdAt,
        })
        .from(schema.leadEvents)
        .where(and(gte(schema.leadEvents.createdAt, since), ne(schema.leadEvents.actor, "claude"), ne(schema.leadEvents.actor, "system")))
        .orderBy(asc(schema.leadEvents.createdAt))
        .limit(300),
    ]);
    detail = { signalsByDay, leadsByDay, rejected, leadList, drafts, edits };
  }

  // Up to 4 recent rejection reasons for each source and query.
  const rejectedSamples: Record<string, string[]> = {};
  for (const r of rejectedRows) {
    const key = `${r.source} · ${r.query || "(no query)"}`;
    const list = (rejectedSamples[key] ??= []);
    if (list.length < 4 && r.verdict) list.push(r.verdict.slice(0, 220));
  }

  return NextResponse.json({
    window: { days, from, to: today },
    signals: signalRows,
    signalLeads: signalLeadRows,
    rejectedSamples,
    leadsWindow,
    leadsAllTime,
    leadStatus,
    emailFinders,
    possibleDuplicates,
    toolUsage: toolRows.map((r) => ({ ...r, notes: r.notes.slice(0, 300) })),
    runs: runRows,
    outbox: outboxRows,
    contacted: contactedRows,
    briefs: briefRows,
    ...(detail ? { detail } : {}),
  });
}
