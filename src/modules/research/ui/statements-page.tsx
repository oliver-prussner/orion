import Link from "next/link";
import { connection } from "next/server";
import { Suspense } from "react";
import { scoreDraftsRepository } from "@/core/db/repositories/score-drafts";
import { statementDraftsRepository, type StatementDraftRow } from "@/core/db/repositories/statement-drafts";
import { checkStatementsFile, StatementsImportError } from "@/core/statements";
import { preview } from "../services/statements-preview";
import { discardStatementsDraftAction, importAllStatementsDraftsAction, importStatementsDraftAction } from "./statements-actions";
import { StatementsImportForm, StatementsTemplateForm } from "./statements-forms";
import { PreviewTable } from "./statements-preview-table";
import { requireUserDb } from "@/core/auth/require-user-db";

/**
 * Importing a company's financial statements from its annual report (issue
 * #188). No free source gives ASX statements (D-030), so they are copied in a
 * Claude chat and checked here before Orion stores them.
 */
export function StatementsPage() {
  return (
    <section className="mx-auto max-w-5xl px-6 py-10">
      <p className="text-sm">
        <Link href="/research" className="underline">
          Research
        </Link>
      </p>
      <h1 className="mt-2 text-2xl font-semibold tracking-tight">Financial statements from annual reports</h1>
      <p className="mt-2 max-w-3xl text-muted">
        For companies Orion has no statements source for, such as ASX listings. Claude copies the income statement, balance sheet and cash flow from the company&apos;s annual report;
        Orion checks them and stores them as company-reported figures, which ratios, valuations, comparisons and forecast checks then use. US companies get theirs from the SEC
        automatically.
      </p>
      <div className="mt-8 flex flex-col gap-10">
        <Suspense fallback={null}>
          <Drafts />
        </Suspense>
        <div>
          <h2 className="text-lg font-semibold">1. Make the instructions</h2>
          <p className="mb-3 mt-1 text-sm text-muted">One file per annual report: the year it covers and the comparative year printed beside it.</p>
          <StatementsTemplateForm />
        </div>
        <div>
          <h2 className="text-lg font-semibold">2. Check and import the file</h2>
          <p className="mb-3 mt-1 text-sm text-muted">
            Orion refuses a balance sheet that does not balance, subtotals larger than their totals, and periods that are not a full year, half or quarter. Compare the key figures with
            the report before you import. Importing a corrected file replaces those periods.
          </p>
          <StatementsImportForm />
        </div>
      </div>
    </section>
  );
}

/** How long the page keeps saying what was imported. */
const IMPORTED_SHOWN_MS = 7 * 24 * 3600 * 1000;

/** One press imports its drafts back to back (about 0.1 s each); a longer gap between two means separate presses. */
const SAME_PRESS_GAP_MS = 3000;

/** What the last import did, so pressing Import never looks like the drafts just vanished, and what to do next. */
function Imported({ drafts, waitingScores }: { drafts: readonly StatementDraftRow[]; waitingScores: number }) {
  if (drafts.length === 0) return null;
  const latest = drafts[0]!.decidedAt!;
  const gap = drafts.findIndex((d, i) => i > 0 && drafts[i - 1]!.decidedAt!.getTime() - d.decidedAt!.getTime() > SAME_PRESS_GAP_MS);
  const batch = gap === -1 ? drafts : drafts.slice(0, gap);
  const names = (rows: readonly StatementDraftRow[]) => [...new Set(rows.map((d) => d.code))].sort().join(", ");
  return (
    <div role="status" className="mb-4 rounded-lg border border-emerald-600 bg-surface px-4 py-3 text-sm">
      <p className="text-base font-semibold">
        Done: {batch.length} {batch.length === 1 ? "file" : "files"} of accounts imported
      </p>
      <p className="mt-1">
        {names(batch)}, on {sydney(latest)} (Sydney time). They leave the list below once imported; Orion&apos;s ratios and valuations now use them.
        {drafts.length > batch.length && ` ${drafts.length} files imported in the last week.`}
      </p>
      {waitingScores > 0 && (
        <p className="mt-1">
          Next:{" "}
          <Link href="/research#score-drafts" className="underline">
            save the {waitingScores} score {waitingScores === 1 ? "proposal" : "proposals"} waiting in Research
          </Link>
          .
        </p>
      )}
    </div>
  );
}

/** Statements saved through the Orion connector, waiting for ollie (T14, D-035), and what was imported in the last week. */
async function Drafts() {
  await connection();
  const ctx = await requireUserDb();
  if (!ctx.ok) return null;
  const { db, user } = ctx;
  const repo = statementDraftsRepository(db, user.id);
  const [drafts, imported, scores] = await Promise.all([
    repo.pending(),
    repo.importedSince(new Date(new Date().getTime() - IMPORTED_SHOWN_MS)),
    scoreDraftsRepository(db, user.id).pending(),
  ]);
  if (drafts.length === 0) {
    return (
      <div id="drafts">
        <h2 className="mb-3 text-lg font-semibold">Waiting for you</h2>
        <Imported drafts={imported} waitingScores={scores.length} />
        <p className="text-sm text-muted">Nothing is waiting to be imported. Accounts Claude copies for you appear here.</p>
      </div>
    );
  }
  const importable = drafts.filter((d) => passesChecks(d.body)).reverse();
  return (
    <div id="drafts">
      <h2 className="text-lg font-semibold">Waiting for you</h2>
      <p className="mb-3 mt-1 text-sm text-muted">
        Statements Claude saved through the Orion connector. Nothing is stored as figures until you compare the key figures with the annual report and import them.
      </p>
      <Imported drafts={imported} waitingScores={scores.length} />
      {importable.length > 1 && (
        <form action={importAllStatementsDraftsAction} aria-label="Import all statements drafts" className="mb-4 rounded-lg border border-border px-4 py-3 text-sm">
          <p className="font-medium">Import all {importable.length} drafts that pass Orion&apos;s checks, oldest first:</p>
          <ul className="mt-1 list-disc pl-5">
            {importable.map((d) => (
              <li key={d.id}>
                {d.companyName} ({d.exchange}: {d.code}): {d.periods.join(", ")}
                <input type="hidden" name="id" value={d.id} />
              </li>
            ))}
          </ul>
          <button type="submit" className="mt-2 rounded border border-border px-3 py-1.5">
            Import all {importable.length}
          </button>
        </form>
      )}
      <ul className="flex flex-col gap-4" aria-label="Statements drafts">
        {drafts.map((d) => (
          <Draft key={d.id} draft={d} />
        ))}
      </ul>
    </div>
  );
}

const sydney = (at: Date) => at.toLocaleString("en-AU", { timeZone: "Australia/Sydney", dateStyle: "medium", timeStyle: "short" });

function passesChecks(body: string): boolean {
  try {
    checkStatementsFile(body);
    return true;
  } catch (error) {
    if (!(error instanceof StatementsImportError)) throw error;
    return false;
  }
}

function Draft({ draft }: { draft: StatementDraftRow }) {
  let checked: ReturnType<typeof checkStatementsFile> | null = null;
  let problems: readonly string[] = [];
  try {
    checked = checkStatementsFile(draft.body);
  } catch (error) {
    if (!(error instanceof StatementsImportError)) throw error;
    problems = error.problems.length ? error.problems : [error.message];
  }
  const button = "rounded border border-border px-3 py-1.5 text-sm";
  return (
    <li className="rounded-lg border border-border px-4 py-3">
      <p className="font-medium">
        {draft.companyName} ({draft.exchange}: {draft.code}): {draft.periods.join(", ")}
      </p>
      <p className="text-xs text-muted">
        From {draft.source}, {sydney(draft.createdAt)}
        {checked ? `. Source: ${checked.file.source.title}` : ""}
        {checked?.file.source.url && (
          <>
            {" "}
            <a href={checked.file.source.url} className="underline" target="_blank" rel="noreferrer">
              open the report
            </a>
          </>
        )}
      </p>
      {checked && <PreviewTable rows={preview(checked.statements)} unitNote={`${checked.file.currency}, in ${checked.file.unit}`} />}
      {checked && checked.warnings.length > 0 && (
        <ul className="mt-2 list-disc pl-5 text-sm text-amber-700 dark:text-amber-300">
          {checked.warnings.map((w) => (
            <li key={w}>{w}</li>
          ))}
        </ul>
      )}
      {problems.length > 0 && (
        <ul className="mt-2 list-disc pl-5 text-sm text-red-600">
          {problems.map((p) => (
            <li key={p}>{p}</li>
          ))}
        </ul>
      )}
      <div className="mt-3 flex gap-2">
        {checked && (
          <form action={importStatementsDraftAction}>
            <input type="hidden" name="id" value={draft.id} />
            <button type="submit" className={button} aria-label={`Import ${draft.code} statements`}>
              Import
            </button>
          </form>
        )}
        <form action={discardStatementsDraftAction}>
          <input type="hidden" name="id" value={draft.id} />
          <button type="submit" className={button} aria-label={`Discard ${draft.code} statements`}>
            Discard
          </button>
        </form>
      </div>
    </li>
  );
}
