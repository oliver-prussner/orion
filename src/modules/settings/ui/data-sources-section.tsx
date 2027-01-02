import type { ReactNode } from "react";
import { NO_SPEND_BUDGET } from "@/core/ai";
import { aiRunsRepository } from "@/core/db/repositories/ai-runs";
import { dataQualityRepository } from "@/core/db/repositories/data-quality";
import { dataStatusRepository, type StoreStatus } from "@/core/db/repositories/data-status";
import { getDb } from "@/core/db/server";
import { dateInTimeZone, type PlainDate } from "@/core/finance";
import { DAILY_JOBS, loadJobHealth, STORAGE_WARNING_SHARE, type JobState } from "@/core/jobs";
import { datesInWords, shortDate } from "@/lib/ui/dates";
import { Disclosure } from "@/lib/ui/disclosure";
import { Empty, Fold, Halves, List, Row, Section, Tag, Topic, Topics } from "@/lib/ui/kit";
import { configurationStatus, freshness, jobName, KNOWN_PROVIDERS, monthStart, providerName } from "../services/data-sources";

const JOB_STATE_TEXT: Record<JobState, string> = {
  ok: "Working",
  failing: "Failing",
  overdue: "Overdue",
  "never-succeeded": "Never worked",
  "never-run": "Never run",
  waiting: "Not run yet",
};
const isFine = (state: JobState) => state === "ok" || state === "waiting";

function formatTime(value: Date | null, timeZone: string): string {
  return value ? new Intl.DateTimeFormat("en-AU", { timeZone, dateStyle: "medium", timeStyle: "short" }).format(value) : "never";
}

/** How Orion's data is doing: what is wrong first, then what is stored, the daily jobs and where it all comes from. */
export async function DataSourcesSection({ userId, timeZone }: { userId: string; timeZone: string }) {
  const db = getDb();
  const status = dataStatusRepository(db);
  const today = dateInTimeZone(new Date(), timeZone);
  const [fx, prices, raw, health, spend, issues] = await Promise.all([
    status.fxRates(),
    status.prices(),
    status.rawResponses(),
    loadJobHealth(db, DAILY_JOBS),
    aiRunsRepository(db, userId).spendSince(new Date(`${monthStart(today)}T00:00:00Z`)),
    dataQualityRepository(db).openIssues(),
  ]);
  const rawByProvider = new Map(raw.map((r) => [r.provider, r]));
  const providerIds = [...new Set([...KNOWN_PROVIDERS.map((p) => p.id), ...raw.map((r) => r.provider)])];
  const jobs = [...health.jobs].sort((a, b) => Number(isFine(a.state)) - Number(isFine(b.state)));
  const neverRan = jobs.every((j) => j.state === "waiting");

  const settings = configurationStatus(process.env);
  const missing = settings.filter((c) => c.required && !c.present).length;
  const read = raw.reduce<Date | null>((latest, r) => (r.lastRetrievedAt && (!latest || r.lastRetrievedAt > latest) ? r.lastRetrievedAt : latest), null);

  return (
    <Halves flush>
      <>
      {health.problems.length > 0 && (
        <Section title="Needs fixing">
          <List label="Job and data problems">
            {health.problems.map((p) => (
              <Row key={`${p.kind}:${p.subject}`} tag={<Tag tone="attention">Fix</Tag>} title={datesInWords(p.text, today)} />
            ))}
          </List>
        </Section>
      )}

      <Section title="Stored figures">
        {prices.length + fx.length === 0 ? (
          <Empty>No prices or exchange rates stored yet. They arrive each morning.</Empty>
        ) : (
          <List label="Stored figures">
            {prices.map((r) => (
              <StoreRow key={`p-${r.provider}`} title="Share prices" unit={r.series === 1 ? "company" : "companies"} row={r} today={today} />
            ))}
            {fx.map((r) => (
              <StoreRow key={`f-${r.provider}`} title="Exchange rates" unit={r.series === 1 ? "currency pair" : "currency pairs"} row={r} today={today} />
            ))}
          </List>
        )}
        {health.storage && <Note>Room in the free database: {health.storage}. Orion warns you at {STORAGE_WARNING_SHARE * 100}%.</Note>}
      </Section>

      <Anchor id="data-quality">
        <Section title="Data quality">
          {issues.length === 0 ? (
            <Empty>No problems found in the stored data.</Empty>
          ) : (
            <List label="Open data quality problems">
              {issues.map((i) => (
                <Row key={i.id} title={`${i.exchangeCode}: ${i.ticker}`} detail={datesInWords(i.detail, today)} right={<span className="text-sm font-normal text-muted">{i.subjectDate && shortDate(i.subjectDate, today)}</span>} />
              ))}
            </List>
          )}
          <Note>
            Checked each morning: price moves of 25% or more with nothing to explain them, more than a week without a price, and balance sheets that do not add up. Orion never corrects these itself, so take care with figures built on them.
          </Note>
        </Section>
      </Anchor>

      </>
      <>
      <Anchor id="job-health">
        <Section title="Scheduled jobs">
          {neverRan ? (
            <Empty>No job has run here yet. They start each morning at 9 am Sydney time.</Empty>
          ) : (
            <>
              <JobList jobs={jobs.filter((j) => !isFine(j.state))} label="Jobs with a problem" timeZone={timeZone} />
              <Fold summary={`${jobs.filter((j) => isFine(j.state)).length} working`}>
                <JobList jobs={jobs.filter((j) => isFine(j.state))} label="Jobs that are working" timeZone={timeZone} plain />
              </Fold>
            </>
          )}
          <Note>Today tells you when a job fails twice in a row or has not worked for two days.</Note>
        </Section>
      </Anchor>

      <Section title="Behind the scenes">
      <Topics>
      <Topic id="data-providers" title="Where the data comes from" answer={`${providerIds.length} sources, last read ${read ? formatTime(read, timeZone) : "never"}`}>
        <ul aria-label="Data providers" className="divide-y divide-border">
          {providerIds.map((id) => {
            const info = KNOWN_PROVIDERS.find((p) => p.id === id);
            const r = rawByProvider.get(id);
            return (
              <li key={id}>
                <Disclosure
                  summary={
                    <span className="min-w-0 flex-1">
                      <span className="block font-semibold">{info?.name ?? id}</span>
                      <span className="mt-0.5 block text-[0.84375rem] text-muted">{r ? `Last read ${formatTime(r.lastRetrievedAt, timeZone)}` : "Not read yet"}</span>
                    </span>
                  }
                >
                  <p className="text-sm text-muted">
                    {info?.provides ?? "Not described yet"}. {info?.state ?? "Unknown provider"}. {r?.responses ?? 0} responses kept{info && ` (decision ${info.decision})`}.
                  </p>
                </Disclosure>
              </li>
            );
          })}
        </ul>
        <Note>Orion keeps each response exactly as it arrived, so every figure can be traced back.</Note>
      </Topic>

      <Topic id="ai-spending" title="AI and spending" answer={`Paid AI is switched off. US$${spend} this month`}>
        <ul aria-label="AI and spending" className="divide-y divide-border">
          <Row title="Paid AI" detail="Orion makes no paid Claude calls. Research is written in your own Claude chats and brought in for you to check." right="Switched off" />
          <Row title="Spent this month" detail={`Limits: US$${NO_SPEND_BUDGET.perRunUsd.toString()} a run, US$${NO_SPEND_BUDGET.monthlyUsd.toString()} a month`} right={`US$${spend}`} />
        </ul>
      </Topic>

      <Topic id="server-settings" title="Server settings" waits={missing > 0} answer={missing > 0 ? `${missing} needed ${missing === 1 ? "one is" : "ones are"} not set` : "Everything needed is set"}>
        <ul aria-label="Server settings" className="divide-y divide-border">
          {settings.map((c) => (
            <Row key={c.name} title={c.name} detail={c.purpose} right={<span className={`text-sm ${c.present ? "text-positive" : c.required ? "text-negative" : "font-normal text-muted"}`}>{c.present ? "Set" : "Not set"}</span>} />
          ))}
        </ul>
        <Note>Only whether each one is set is shown. The secrets themselves never leave the server.</Note>
      </Topic>
      </Topics>
      </Section>
      </>
    </Halves>
  );
}

/** Other screens link here by this id. */
function Anchor({ id, children }: { id: string; children: ReactNode }) {
  return (
    <div id={id} className="scroll-mt-4">
      {children}
    </div>
  );
}

function Note({ children }: { children: ReactNode }) {
  return <p className="mt-2 px-1 text-[0.84375rem] text-muted">{children}</p>;
}

function StoreRow({ title, unit, row: r, today }: { title: string; unit: string; row: StoreStatus; today: PlainDate }) {
  const behind = freshness(r.latestDate, today) === "behind";
  return (
    <Row
      title={title}
      detail={`${r.series} ${unit} from ${providerName(r.provider)}`}
      right={<span className={behind ? "text-negative" : "text-positive"}>{r.latestDate === null ? "None yet" : behind ? "Behind" : "Up to date"}</span>}
      rightDetail={r.latestDate && `to ${shortDate(r.latestDate, today)}`}
    />
  );
}

type Job = Awaited<ReturnType<typeof loadJobHealth>>["jobs"][number];

function JobList({ jobs, label, timeZone, plain = false }: { jobs: readonly Job[]; label: string; timeZone: string; plain?: boolean }) {
  if (jobs.length === 0) return null;
  return (
    <ul aria-label={label} className={plain ? "divide-y divide-border" : "card mb-2.5 divide-y divide-border px-4"}>
      {jobs.map((j) => (
        <li key={j.type} className="py-3 text-[0.9375rem]">
          <div className="flex justify-between gap-3">
            <span className="font-semibold">{jobName(j.type)}</span>
            <span className={`shrink-0 text-sm font-semibold ${isFine(j.state) ? "text-muted" : "text-negative"}`}>{JOB_STATE_TEXT[j.state]}</span>
          </div>
          <p className="mt-0.5 text-[0.84375rem] text-muted">
            Last worked {formatTime(j.lastSuccessAt, timeZone)}
            {j.failuresInARow > 0 && `. Failed ${j.failuresInARow} in a row, last ${formatTime(j.lastFailureAt, timeZone)}`}
          </p>
          {j.failuresInARow > 0 && j.lastError && <p className="mt-1 text-[0.84375rem] break-words text-negative">{j.lastError}</p>}
        </li>
      ))}
    </ul>
  );
}
