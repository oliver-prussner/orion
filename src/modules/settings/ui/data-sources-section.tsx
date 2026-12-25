import { NO_SPEND_BUDGET } from "@/core/ai";
import { aiRunsRepository } from "@/core/db/repositories/ai-runs";
import { dataQualityRepository } from "@/core/db/repositories/data-quality";
import { dataStatusRepository, type StoreStatus } from "@/core/db/repositories/data-status";
import { getDb } from "@/core/db/server";
import { dateInTimeZone, type PlainDate } from "@/core/finance";
import { DAILY_JOBS, loadJobHealth, type JobState } from "@/core/jobs";
import { configurationStatus, freshness, KNOWN_PROVIDERS, monthStart, providerName, type Freshness } from "../services/data-sources";

const FRESHNESS_TEXT: Record<Freshness, string> = { current: "Up to date", behind: "Behind", empty: "No data yet" };
const JOB_STATE_TEXT: Record<JobState, string> = {
  ok: "Working",
  failing: "Failing",
  overdue: "Overdue",
  "never-succeeded": "Never succeeded",
  "never-run": "Never run",
  waiting: "Not run yet",
};

function formatTime(value: Date | null, timeZone: string): string {
  return value ? new Intl.DateTimeFormat("en-AU", { timeZone, dateStyle: "medium", timeStyle: "short" }).format(value) : "Never";
}

const th = "py-2 pr-4 font-normal";
const td = "py-2 pr-4";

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

  return (
    <div className="flex flex-col gap-8">
      <div>
        <h3 className="mb-2 font-medium">Providers</h3>
        <table className="w-full text-left text-sm" aria-label="Data providers">
          <thead className="text-muted">
            <tr>
              <th scope="col" className={th}>Provider</th>
              <th scope="col" className={th}>Provides</th>
              <th scope="col" className={th}>Status</th>
              <th scope="col" className={th}>Responses kept</th>
              <th scope="col" className={th}>Last fetched</th>
            </tr>
          </thead>
          <tbody>
            {providerIds.map((id) => {
              const info = KNOWN_PROVIDERS.find((p) => p.id === id);
              const r = rawByProvider.get(id);
              return (
                <tr key={id} className="border-t border-border align-top">
                  <th scope="row" className={`${td} font-normal`}>{info?.name ?? id}</th>
                  <td className={td}>{info?.provides ?? "Not described yet"}</td>
                  <td className={td}>
                    {info?.state ?? "Unknown provider"}
                    {info && <div className="text-xs text-muted">Decision: {info.decision}</div>}
                  </td>
                  <td className={td}>{r?.responses ?? 0}</td>
                  <td className={td}>{formatTime(r?.lastRetrievedAt ?? null, timeZone)}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
        <p className="mt-2 text-xs text-muted">
          Orion keeps each provider response exactly as received, so figures can be traced back to their source.
        </p>
      </div>

      <StoreTable title="Exchange rates" label="Stored exchange rates" seriesLabel="Currency pairs" rows={fx} today={today} timeZone={timeZone} />
      <StoreTable title="Prices" label="Stored prices" seriesLabel="Securities" rows={prices} today={today} timeZone={timeZone} />

      <div id="data-quality">
        <h3 className="mb-2 font-medium">Data quality</h3>
        <p className="mb-2 text-sm text-muted">
          Checked each morning: price moves over 40% with no split and no surge in trading to explain them, more than a week without a price, and balance sheets that do not add up. Nothing is corrected
          automatically; treat figures built on these with care.
        </p>
        {issues.length === 0 ? (
          <p className="text-sm">No problems found in the stored data.</p>
        ) : (
          <table className="w-full text-left text-sm" aria-label="Open data quality problems">
            <thead className="text-muted">
              <tr>
                <th scope="col" className={th}>Security</th>
                <th scope="col" className={th}>Date</th>
                <th scope="col" className={th}>Problem</th>
              </tr>
            </thead>
            <tbody>
              {issues.map((i) => (
                <tr key={i.id} className="border-t border-border align-top">
                  <th scope="row" className={`${td} font-normal`}>
                    {i.exchangeCode}: {i.ticker}
                  </th>
                  <td className={td}>{i.subjectDate}</td>
                  <td className={td}>{i.detail}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>

      <div id="job-health">
        <h3 className="mb-2 font-medium">Scheduled jobs</h3>
        <p className="mb-2 text-sm text-muted">
          Each job runs every morning from 9 am Sydney time. A job is flagged on the dashboard and in the daily digest when it fails twice in a row or has not
          succeeded for two days, and so is stored data more than five days old.
        </p>
        {health.problems.length > 0 && (
          <ul className="mb-3 flex flex-col gap-1 text-sm text-red-600 dark:text-red-400" aria-label="Job and data problems">
            {health.problems.map((p) => (
              <li key={`${p.kind}:${p.subject}`}>{p.text}</li>
            ))}
          </ul>
        )}
        {health.jobs.every((j) => j.state === "waiting") ? (
          <p className="text-sm text-muted">No scheduled job has run in this environment yet. The scheduler starts them each morning at 9 am Sydney time.</p>
        ) : (
          <table className="w-full text-left text-sm" aria-label="Scheduled jobs">
            <thead className="text-muted">
              <tr>
                <th scope="col" className={th}>Job</th>
                <th scope="col" className={th}>State</th>
                <th scope="col" className={th}>Last success</th>
                <th scope="col" className={th}>Last failure</th>
              </tr>
            </thead>
            <tbody>
              {health.jobs.map((j) => (
                <tr key={j.type} className="border-t border-border align-top">
                  <th scope="row" className={`${td} font-normal`}>{j.type}</th>
                  <td className={`${td} ${j.state === "ok" || j.state === "waiting" ? "" : "text-red-600 dark:text-red-400"}`}>
                    {JOB_STATE_TEXT[j.state]}
                    {j.failuresInARow > 0 && <div className="text-xs">Failed {j.failuresInARow} in a row</div>}
                  </td>
                  <td className={td}>{formatTime(j.lastSuccessAt, timeZone)}</td>
                  <td className={td}>
                    {formatTime(j.lastFailureAt, timeZone)}
                    {j.lastError && <div className="text-xs text-red-600 dark:text-red-400">{j.lastError}</div>}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>

      <div>
        <h3 className="mb-2 font-medium">AI analyst</h3>
        <p className="text-sm">
          Switched off. Orion makes no Claude API calls during the build (decision D-018); research written in Claude sessions is imported as files instead.
        </p>
        <p className="mt-1 text-sm text-muted">
          API spend this month: US${spend}. Spending limits: US${NO_SPEND_BUDGET.perRunUsd.toString()} a run, US${NO_SPEND_BUDGET.monthlyUsd.toString()} a month.
        </p>
      </div>

      <div>
        <h3 className="mb-2 font-medium">Server settings</h3>
        <ul className="flex flex-col gap-1 text-sm" aria-label="Server settings">
          {configurationStatus(process.env).map((c) => (
            <li key={c.name}>
              <span className={c.present ? "" : c.required ? "text-red-600 dark:text-red-400" : "text-muted"}>{c.present ? "Set" : "Not set"}</span>
              {": "}
              {c.name} <span className="text-muted">({c.purpose})</span>
            </li>
          ))}
        </ul>
        <p className="mt-2 text-xs text-muted">Only whether each setting exists is shown. Secret values never leave the server.</p>
      </div>
    </div>
  );
}

function StoreTable({
  title,
  label,
  seriesLabel,
  rows,
  today,
  timeZone,
}: {
  title: string;
  label: string;
  seriesLabel: string;
  rows: StoreStatus[];
  today: PlainDate;
  timeZone: string;
}) {
  return (
    <div>
      <h3 className="mb-2 font-medium">{title}</h3>
      {rows.length === 0 ? (
        <p className="text-sm text-muted">None stored yet.</p>
      ) : (
        <table className="w-full text-left text-sm" aria-label={label}>
          <thead className="text-muted">
            <tr>
              <th scope="col" className={th}>Provider</th>
              <th scope="col" className={th}>{seriesLabel}</th>
              <th scope="col" className={th}>Rows</th>
              <th scope="col" className={th}>Latest date</th>
              <th scope="col" className={th}>State</th>
              <th scope="col" className={th}>Last stored</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => {
              const state = freshness(r.latestDate, today);
              return (
                <tr key={r.provider} className="border-t border-border">
                  <th scope="row" className={`${td} font-normal`}>{providerName(r.provider)}</th>
                  <td className={td}>{r.series}</td>
                  <td className={td}>{r.rows}</td>
                  <td className={td}>{r.latestDate ?? "None"}</td>
                  <td className={`${td} ${state === "behind" ? "text-red-600 dark:text-red-400" : ""}`}>{FRESHNESS_TEXT[state]}</td>
                  <td className={td}>{formatTime(r.lastRetrievedAt, timeZone)}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      )}
    </div>
  );
}
