import Link from "next/link";
import { connection } from "next/server";
import { Suspense } from "react";
import { researchRepository, type ReportListItem } from "@/core/db/repositories/research";
import { dateInTimeZone } from "@/core/finance";
import { loadStaleResearch } from "@/core/research/staleness-load";
import type { StaleItem } from "@/core/research/staleness";
import { researchModule } from "../index";
import { ChecklistSection } from "./checklist-section";
import { ImportForm } from "./import-form";
import { TemplateForm } from "./template-form";
import { requireUserDb } from "@/core/auth/require-user-db";
import { scoreDraftsRepository, type ScoreDraft } from "@/core/db/repositories/score-drafts";
import { securityMasterRepository } from "@/core/db/repositories/securities";
import { saveAllScoreDraftsAction } from "./score-actions";

export function ResearchPage() {
  return (
    <section className="mx-auto max-w-5xl px-6 py-10">
      <h1 className="text-2xl font-semibold tracking-tight">{researchModule.label}</h1>
      <p className="mt-2 text-muted">{researchModule.summary}</p>
      <form action="/research/search" role="search" aria-label="Find a security" className="mt-4 flex flex-wrap items-end gap-3">
        <label className="flex flex-col gap-1 text-sm">
          Find a security (ticker or name)
          <input name="q" type="search" maxLength={60} className="rounded border border-border bg-transparent px-2 py-1.5" />
        </label>
        <button type="submit" className="rounded border border-border px-3 py-1.5 text-sm">
          Search
        </button>
      </form>
      <p className="mt-3 text-sm">
        <Link href="/research/scorecard" className="underline">
          Prediction scorecard
        </Link>{" "}
        <span className="text-muted">shows how your valuations&apos; probabilities and expected returns have turned out.</span>{" "}
        <Link href="/research/proof-gate" className="underline">
          Proof of value
        </Link>{" "}
        <span className="text-muted">tracks whether Orion is earning its first paid step.</span>
      </p>
      <p className="mt-1 text-sm">
        <Link href="/research/discover" className="underline">
          Discover
        </Link>{" "}
        <span className="text-muted">shows every security by coverage and runs screens where every criterion is visible.</span>{" "}
        <Link href="/research/sources" className="underline">
          Source track record
        </Link>{" "}
        <span className="text-muted">shows which publishers proved right.</span>
      </p>
      <Suspense fallback={<p className="mt-8 text-sm text-muted">Loading…</p>}>
        <ResearchContent />
      </Suspense>
    </section>
  );
}

async function ResearchContent() {
  await connection();
  const ctx = await requireUserDb();
  if (!ctx.ok) return <Notice>{ctx.message}</Notice>;
  const { db, user } = ctx;
  const today = dateInTimeZone(new Date(), "Australia/Sydney");
  const [reports, stale, scoreDrafts] = await Promise.all([researchRepository(db, user.id).listReports(), loadStaleResearch(db, user.id, today), scoreDraftsRepository(db, user.id).pending()]);
  const draftLabels = await securityMasterRepository(db).findByIdsWithExchange([...new Set(scoreDrafts.map((d) => d.securityId))]);

  return (
    <div className="mt-8 flex flex-col gap-10">
      <StaleQueue items={stale} />
      <ScoreDraftsWaiting drafts={scoreDrafts} labels={new Map([...draftLabels].map(([id, s]) => [id, `${s.exchangeCode}:${s.ticker}`]))} />
      <div>
        <h2 className="mb-3 text-lg font-semibold">Research library</h2>
        {reports.length === 0 ? <Notice>No research yet. Make the instructions below, run them in Claude, then import the file.</Notice> : <ReportTable reports={reports} today={today} />}
      </div>
      <div>
        <h2 className="text-lg font-semibold">1. Make the research instructions</h2>
        <p className="mb-3 mt-1 text-sm text-muted">
          Research is written in your own Claude chats (no API costs) and imported here. The instructions set Orion&apos;s template and evidence rules, plus your research checklist below.
        </p>
        <TemplateForm />
      </div>
      <div>
        <h2 className="text-lg font-semibold">2. Import the research file</h2>
        <p className="mb-3 mt-1 text-sm text-muted">Orion checks every section, claim and source. Imported research stays a draft until you publish it.</p>
        <ImportForm />
      </div>
      <p className="text-sm">
        No financial statements for an ASX company?{" "}
        <Link href="/research/statements" className="underline">
          Import them from its annual report
        </Link>
        .
      </p>
      <ChecklistSection db={db} userId={user.id} />
    </div>
  );
}

function statusOf(versions: ReportListItem["versions"], today: string): string {
  const published = versions.find((v) => v.status === "published");
  const draft = versions.find((v) => v.status === "draft");
  if (published?.reviewDueOn && published.reviewDueOn <= today) return "Review due";
  if (published) return `Published ${published.publishedAt!.toISOString().slice(0, 10)}${draft ? ", newer draft" : ""}`;
  return "Draft";
}

function ReportTable({ reports, today }: { reports: ReportListItem[]; today: string }) {
  return (
    <div className="overflow-x-auto">
      <table className="w-full text-left text-sm">
        <thead className="text-muted">
          <tr>
            <th className="py-1 pr-3 font-normal">Security</th>
            <th className="py-1 pr-3 font-normal">Status</th>
            <th className="py-1 pr-3 font-normal">Summary</th>
            <th className="py-1 font-normal">Versions</th>
          </tr>
        </thead>
        <tbody>
          {reports.map(({ report, security, versions }) => (
            <tr key={report.id} className="border-t border-border align-top">
              <td className="py-2 pr-3">
                <Link href={`/research/security/${security.id}`} className="font-medium underline">
                  {security.ticker}
                </Link>{" "}
                <span className="text-muted">{security.exchange}</span>
                <div className="text-xs text-muted">{security.name}</div>
              </td>
              <td className="py-2 pr-3 whitespace-nowrap">{statusOf(versions, today)}</td>
              <td className="py-2 pr-3">{versions[0]?.summary}</td>
              <td className="py-2">
                <ul className="flex flex-col gap-1">
                  {versions.map((v) => (
                    <li key={v.id}>
                      <Link href={`/research/${v.id}`} className="underline">
                        v{v.versionNumber}
                      </Link>{" "}
                      <span className="text-xs text-muted">
                        {v.status} · as of {v.asOf}
                      </span>
                    </li>
                  ))}
                </ul>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function Notice({ children }: { children: React.ReactNode }) {
  return <p className="rounded-lg border border-border bg-surface px-4 py-3 text-sm text-muted">{children}</p>;
}

/** Held and watched companies whose work predates results, a big announcement or a 10% move. */
function StaleQueue({ items }: { items: readonly StaleItem[] }) {
  return (
    <div>
      <h2 id="needs-re-research" className="text-lg font-semibold">
        Needs re-research
      </h2>
      <p className="mb-3 mt-1 text-sm text-muted">
        Held and watched companies whose published research, latest valuation or scores were done before new results, a big announcement (takeover, guidance, capital raise, or anything marked
        material) or a price move of 10% or more. Claude can pick these up through the connector.
      </p>
      {items.length === 0 ? (
        <Notice>Nothing to re-research: no held or watched company has news or a big price move since its research.</Notice>
      ) : (
        <ul className="flex flex-col gap-2 text-sm" aria-labelledby="needs-re-research">
          {items.map((s) => (
            <li key={s.securityId} className="rounded-lg border border-border px-4 py-3">
              <Link className="font-medium underline" href={`/research/security/${s.securityId}`}>
                {s.code}
              </Link>{" "}
              <span>{s.name}</span> <span className="text-muted">{s.held ? "held" : "watched"}</span>
              <p className="mt-1">{s.reason}.</p>
              <ul className="mt-1 list-disc pl-5 text-muted">
                {s.triggers.slice(0, 3).map((t) => (
                  <li key={`${t.kind}:${t.on}:${t.text}`}>
                    {t.on}: {t.url ? (
                      <a className="underline" href={t.url} rel="noreferrer" target="_blank">
                        {t.text}
                      </a>
                    ) : (
                      t.text
                    )}
                  </li>
                ))}
              </ul>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}


/** Score proposals Claude saved through the connector, with one button to save them all as ollie's own scores. */
function ScoreDraftsWaiting({ drafts, labels }: { drafts: readonly ScoreDraft[]; labels: ReadonlyMap<string, string> }) {
  if (drafts.length === 0) return null;
  const ordered = [...drafts.filter((d) => d.kind === "quality"), ...drafts.filter((d) => d.kind === "opportunity")];
  return (
    <section aria-labelledby="score-drafts">
      <h2 id="score-drafts" className="text-lg font-semibold">
        Score proposals waiting for you
      </h2>
      <p className="mb-3 mt-1 text-sm text-muted">
        Judgements Claude proposed through the Orion connector, each with its reasons. Open a company to check or change one in the score form, or save them all as proposed. Orion still measures its own factors from stored statements, valuations and prices.
      </p>
      <form action={saveAllScoreDraftsAction} aria-label="Save all score proposals" className="text-sm">
        <ul className="list-disc pl-5" aria-label="Score proposals">
          {ordered.map((d) => (
            <li key={d.id}>
              <Link href={`/research/security/${d.securityId}#scores`} className="underline">
                {labels.get(d.securityId) ?? "Unknown security"}
              </Link>
              : {d.kind} score ({d.templateId}), {Object.keys(d.judgements).length} judgements and {Object.keys(d.metrics).length} figures proposed
              <input type="hidden" name="draftId" value={d.id} />
            </li>
          ))}
        </ul>
        <button type="submit" className="mt-2 rounded border border-border px-3 py-1.5">
          Save all {ordered.length} as my scores
        </button>
      </form>
    </section>
  );
}
