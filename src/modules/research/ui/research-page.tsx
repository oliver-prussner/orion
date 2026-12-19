import Link from "next/link";
import { connection } from "next/server";
import { Suspense } from "react";
import { signedInUser } from "@/core/auth/server";
import { researchRepository, type ReportListItem } from "@/core/db/repositories/research";
import { databaseConfigured, getDb } from "@/core/db/server";
import { dateInTimeZone } from "@/core/finance";
import { researchModule } from "../index";
import { ChecklistSection } from "./checklist-section";
import { ImportForm } from "./import-form";
import { TemplateForm } from "./template-form";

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
        <span className="text-muted">shows every security by coverage and runs screens where every criterion is visible.</span>
      </p>
      <Suspense fallback={<p className="mt-8 text-sm text-muted">Loading…</p>}>
        <ResearchContent />
      </Suspense>
    </section>
  );
}

async function ResearchContent() {
  await connection();
  if (!databaseConfigured()) return <Notice>The database is not connected in this environment, so there is nothing to show yet.</Notice>;
  const user = await signedInUser();
  if (!user) return <Notice>Please sign in again.</Notice>;
  const reports = await researchRepository(getDb(), user.id).listReports();
  const today = dateInTimeZone(new Date(), "Australia/Sydney");

  return (
    <div className="mt-8 flex flex-col gap-10">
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
      <ChecklistSection db={getDb()} userId={user.id} />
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
