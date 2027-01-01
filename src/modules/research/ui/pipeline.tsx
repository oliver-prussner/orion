import Link from "next/link";
import { firstLooksRepository } from "@/core/db/repositories/first-looks";
import { researchPipelineRepository } from "@/core/db/repositories/research-pipeline";
import { securityMasterRepository } from "@/core/db/repositories/securities";
import type { getDb } from "@/core/db/server";
import { addDays, dateInTimeZone, toDecimal, type PlainDate } from "@/core/finance";
import { listingKey, newestLooks, type FirstLook } from "@/core/research/first-looks";
import {
  ASX_SHARE,
  COST_PER_QUALIFIED_TARGET,
  costByStage,
  costOf,
  costPerQualified,
  LEAD_SOURCES,
  marketSplit,
  newestLeads,
  OLD_COST_PER_QUALIFIED,
  pipelineWarnings,
  PRIORITY_WEIGHTS,
  sourceYields,
  stageCounts,
  startedSince,
  waitingAfter,
  WEEK_BUDGET_USD,
  type PriorityInput,
  type ResearchLead,
  type ResearchStage,
  type RunKind,
} from "@/core/research/pipeline";
import { companyHref } from "@/lib/company-links";
import { datesInWords, shortDate } from "@/lib/ui/dates";
import { Empty, Section, SmallPrint, Topic, Topics } from "@/lib/ui/kit";
import { PhoneTable } from "@/lib/ui/phone-table";
import { lookValueLine } from "./first-looks";

type Database = ReturnType<typeof getDb>;
const DAYS = 30;
const LESSONS = 5;

const STAGES: Readonly<Record<ResearchStage, string>> = { discovery: "Found", screen: "Quick check", assessment: "Valued roughly", deep: "Researched in full" };
const COST_LABELS: Readonly<Record<string, string>> = { ...STAGES, start: "Starting up", review: "Weekly review", weekly_review: "Weekly review", bear_case: "Case against", "not split": "Not split by stage" };
const SCORE_LABELS: Readonly<Record<PriorityInput, string>> = { upside: "Room to rise", early: "Not in the price yet", likelihood: "How likely", catalyst: "A believable event ahead", quality: "Quality of the business", downside: "Holds up if wrong", evidence: "Evidence" };
const RUNS: Readonly<Record<RunKind, string>> = { daily: "Daily research", deep: "Deep research", bear_case: "Case against", weekly_review: "Weekly review" };

const sourceLabel = (source: string) => (LEAD_SOURCES as Readonly<Record<string, string>>)[source] ?? source;

function Ranked({ lead, look, securityId, rank, today }: { lead: ResearchLead; look: FirstLook | undefined; securityId: string | undefined; rank: number; today: PlainDate }) {
  return (
    <Topic id={`shortlist-${listingKey(lead)}`} title={`${rank}. ${lead.companyName}`} answer={`${listingKey(lead)}, ${lead.priority ?? 0} out of 100`}>
      <div className="flex flex-col gap-3 text-[0.9375rem] leading-snug">
        {look && <p>{lookValueLine(look, today)}</p>}
        <p>{datesInWords(lead.reason, today)}</p>
        <p>
          <span className="font-semibold">What is happening: </span>
          {datesInWords(lead.whatHappened, today)}
        </p>
        {lead.risk && (
          <p>
            <span className="font-semibold">What could go wrong: </span>
            {datesInWords(lead.risk, today)}
          </p>
        )}
        {lead.actBy && <p>Decide by {shortDate(lead.actBy, today)}.</p>}
        {lead.scores && (
          <dl className="grid grid-cols-[1fr_auto] gap-x-4 gap-y-1 text-muted">
            {(Object.keys(PRIORITY_WEIGHTS) as PriorityInput[]).map((k) => (
              <div key={k} className="contents">
                <dt>{SCORE_LABELS[k]}</dt>
                <dd className="figure">{lead.scores![k]} of 5</dd>
              </div>
            ))}
          </dl>
        )}
        {securityId && (
          <Link href={companyHref(securityId)} className="inline-flex min-h-11 items-center font-semibold text-accent">
            Open {lead.companyName}
          </Link>
        )}
      </div>
    </Topic>
  );
}

/** How far companies got, what the looking cost and what each source of names led to (D-182). */
export async function ResearchPipeline({ db, userId, today }: { db: Database; userId: string; today: PlainDate }) {
  const now = new Date();
  const repo = researchPipelineRepository(db, userId);
  const [leads, runs, allLooks] = await Promise.all([repo.leads(), repo.runs(), firstLooksRepository(db, userId).all()]);
  if (leads.length === 0 && runs.length === 0) return <Empty>Nothing here yet. After Claude&apos;s next research session this shows the companies it found, how far each got, and what the looking cost.</Empty>;

  const newest = newestLeads(leads);
  const looks = newestLooks(allLooks);
  const shortlist = waitingAfter("deep", newest.values(), today);
  const ids = new Map<string, string>();
  const master = securityMasterRepository(db);
  for (const exchange of new Set(shortlist.map((l) => l.exchangeCode))) {
    for (const [ticker, s] of await master.findActive(exchange, shortlist.filter((l) => l.exchangeCode === exchange).map((l) => l.ticker))) ids.set(`${exchange}:${ticker}`, s.id);
  }
  const here = leads.filter((l) => l.recordedOn > addDays(today, -DAYS));
  const ran = startedSince(runs, now, DAYS);
  const warnings = pipelineWarnings(leads, runs, today, now);
  const week = costOf(startedSince(runs, now, 7));
  const each = costPerQualified(here, ran);
  const stages = [...costByStage(ran)];
  const split = marketSplit(here, today, DAYS);
  const unknown = ran.filter((r) => !r.costUsd).length;
  const learned = runs.filter((r) => r.lesson ?? r.change).slice(0, LESSONS);
  return (
    <div className="flex flex-col gap-6">
      <Section title="Shortlist">
        <p className="mb-3 text-[0.9375rem] text-muted">Companies Claude researched in full that still look worth buying at the price then. The number out of 100 puts them in reading order. It is not advice, and not Orion&apos;s opportunity score.</p>
        {shortlist.length === 0 ? (
          <Empty>No company has come through the whole pipeline yet.</Empty>
        ) : (
          <Topics>
            {shortlist.map((l, i) => (
              <Ranked key={listingKey(l)} lead={l} look={looks.get(listingKey(l))} securityId={ids.get(listingKey(l))} rank={i + 1} today={today} />
            ))}
          </Topics>
        )}
      </Section>

      {warnings.length > 0 && (
        <Section title="Needs fixing">
          <ul className="card flex flex-col gap-3 p-4 text-[0.9375rem] leading-snug">
            {warnings.map((w) => (
              <li key={w}>{w}</li>
            ))}
          </ul>
        </Section>
      )}

      <Section title={`How far companies got in ${DAYS} days`}>
        <PhoneTable
          label="Companies by stage"
          columns={["Stage", "Companies", "Went on", "On hold", "Rejected"]}
          rows={stageCounts(here).map((s) => ({ id: s.stage, cells: [STAGES[s.stage], s.companies, s.advanced, s.parked, s.rejected] }))}
        />
        {split.asxShare !== null && (
          <p className="mt-3 text-[0.9375rem] text-muted">
            {Math.round(split.asxShare * 100)}% of those quickly checked were Australian. The aim is {ASX_SHARE * 100}%.
          </p>
        )}
      </Section>

      <Section title="What the looking used">
        <p className="mb-3 text-[0.9375rem]">
          About US${week.toFixed(0)} of Claude use in the last seven days, against a limit of US${WEEK_BUDGET_USD}. {each ? `Each company worth full research took about US$${each.toFixed(0)} over ${DAYS} days. The aim is under US$${COST_PER_QUALIFIED_TARGET}; it was about US$${OLD_COST_PER_QUALIFIED} before this pipeline.` : "There is no cost for each good company yet."}
        </p>
        {stages.length > 0 && <PhoneTable label="Cost by stage" columns={["Stage", "About"]} rows={stages.map(([stage, cost]) => ({ id: stage, cells: [COST_LABELS[stage] ?? stage, `US$${toDecimal(cost).toFixed(2)}`] }))} />}
        {unknown > 0 && <p className="mt-3 text-[0.9375rem] text-muted">{unknown === 1 ? "1 session has" : `${unknown} sessions have`} no cost yet. The next session fills it in.</p>}
      </Section>

      <Section title="Where good companies came from">
        <PhoneTable label="Companies by source" columns={["Source", "Found", "Checked", "Valued", "Worth full research"]} rows={sourceYields(here).map((s) => ({ id: s.source, cells: [sourceLabel(s.source), s.found, s.screened, s.assessed, s.qualified] }))} />
      </Section>

      {learned.length > 0 && (
        <Section title="What Claude learned">
          <ul className="card flex flex-col gap-4 p-4 text-[0.9375rem] leading-snug">
            {learned.map((r) => (
              <li key={r.id}>
                <span className="block text-[0.84375rem] text-muted">
                  {RUNS[r.kind]}, {shortDate(dateInTimeZone(r.startedAt, "Australia/Sydney"), today)}
                </span>
                {r.lesson && <span className="block">{r.lesson}</span>}
                {r.change && <span className="mt-1 block text-muted">Changed: {r.change}</span>}
              </li>
            ))}
          </ul>
        </Section>
      )}

      <SmallPrint>
        <p>Every company goes through the same steps and stops at the first it fails: found, quick check, rough value, full research. Costs are Claude&apos;s own estimate of what its work would cost at list prices. They come out of your Claude plan, so they are not a bill. A session&apos;s cost is shared between steps by how much was read in each.</p>
      </SmallPrint>
    </div>
  );
}
