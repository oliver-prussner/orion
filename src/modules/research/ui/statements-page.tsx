import Link from "next/link";
import { connection } from "next/server";
import { Suspense } from "react";
import { requireUserDb } from "@/core/auth/require-user-db";
import { scoreDraftsRepository } from "@/core/db/repositories/score-drafts";
import { statementDraftsRepository, type StatementDraftRow } from "@/core/db/repositories/statement-drafts";
import { checkStatementsFile, StatementsImportError } from "@/core/statements";
import { Approval } from "@/lib/ui/approval";
import { Empty, Fold, PageTitle, Section, Tag } from "@/lib/ui/kit";
import { LoadingScreen } from "@/lib/ui/loading-screen";
import { preview } from "../services/statements-preview";
import { QUIET_BUTTON } from "./field";
import { discardStatementsDraftAction, importStatementsDraftsAction } from "./statements-actions";
import { StatementsImportForm, StatementsTemplateForm } from "./statements-forms";
import { ImportAll } from "./statements-import-all";
import { PreviewTable } from "./statements-preview-table";

/**
 * Importing a company's financial statements from its annual report (issue
 * #188). No free source gives ASX statements (D-030), so they are copied in a
 * Claude chat and checked here before Orion stores them. What waits for ollie
 * comes first; doing one by hand is folded below.
 */
export function StatementsPage() {
  return (
    <section className="page">
      <PageTitle title="Company accounts" back={{ href: "/research", label: "Companies" }}>
        Figures copied from annual reports, for companies with no free feed such as those on the ASX. US companies get theirs from the SEC by themselves.
      </PageTitle>
      <div className="mt-6 flex flex-col gap-8">
        <Suspense fallback={<LoadingScreen parts={["heading", "story", "story", "story"]} className="flex flex-col gap-3" />}>
          <Drafts />
        </Suspense>
        <Section title="Copy a report yourself">
          <div className="flex flex-col gap-3">
            <Fold summary="1. Make the instructions">
              <p className="mb-3 text-sm text-muted">One file per annual report: the year it covers and the comparative year printed beside it.</p>
              <StatementsTemplateForm />
            </Fold>
            <Fold summary="2. Check and import the file">
              <p className="mb-3 text-sm text-muted">
                Orion refuses a balance sheet that does not balance, subtotals larger than their totals, and periods that are not a full year, half or quarter. Importing a corrected file replaces
                those periods.
              </p>
              <StatementsImportForm />
            </Fold>
          </div>
        </Section>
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
    <section aria-label="Imported lately" className="card p-4 text-[0.9375rem]">
      <p className="font-semibold text-positive">
        Done: {batch.length} {batch.length === 1 ? "file" : "files"} of accounts imported
      </p>
      <p className="mt-1.5">
        {names(batch)}, on {sydney(latest)} (Sydney time). Ratios and valuations now use them.
        {drafts.length > batch.length && ` ${drafts.length} files imported in the last week.`}
      </p>
      {waitingScores > 0 && (
        <p className="mt-1.5">
          Next:{" "}
          <Link href="/research#score-drafts" className="underline">
            save the {waitingScores} score {waitingScores === 1 ? "proposal" : "proposals"} waiting on Companies
          </Link>
          .
        </p>
      )}
    </section>
  );
}

/** Statements saved through the Orion connector, waiting for ollie (T14, D-035), and what was imported in the last week. */
async function Drafts() {
  await connection();
  const ctx = await requireUserDb();
  if (!ctx.ok) return <Empty>{ctx.message}</Empty>;
  const { db, user } = ctx;
  const repo = statementDraftsRepository(db, user.id);
  const [drafts, imported, scores] = await Promise.all([
    repo.pending(),
    repo.importedSince(new Date(new Date().getTime() - IMPORTED_SHOWN_MS)),
    scoreDraftsRepository(db, user.id).pending(),
  ]);
  const checked = drafts.map((draft) => ({ draft, check: checkDraft(draft.body) }));
  // Oldest first, so a later report's figures replace an earlier one's.
  const ready = checked.filter(({ check }) => check.file).reverse();
  const refused = checked.filter(({ check }) => !check.file);
  const cards = ready.length > 0 && (
    <ul className="grid grid-cols-1 items-start gap-3 lg:grid-cols-2" aria-label="Accounts to import">
      {ready.map(({ draft, check }) => (
        <li key={draft.id}>
          <ReadyDraft draft={draft} file={check.file!} folded={ready.length > 1} />
        </li>
      ))}
    </ul>
  );
  return (
    <>
      <div id="drafts" className="scroll-mt-4">
        <Section title="Waiting for you">
          {drafts.length === 0 ? (
            <Empty>Nothing is waiting to be imported. Accounts Claude copies for you appear here.</Empty>
          ) : (
            <div className="flex flex-col gap-3">
              {ready.length > 1 ? (
                <ImportAll
                  ids={ready.map(({ draft }) => draft.id)}
                  action={importStatementsDraftsAction}
                  list={
                    <>
                      <p className="text-muted">Compare each one below with its report first, or import them together.</p>
                      <ul className="flex flex-col gap-1">
                        {ready.map(({ draft }) => (
                          <li key={draft.id}>{draftName(draft)}</li>
                        ))}
                      </ul>
                    </>
                  }
                >
                  {cards}
                </ImportAll>
              ) : (
                cards
              )}
              {refused.map(({ draft, check }) => (
                <RefusedDraft key={draft.id} draft={draft} problems={check.problems} />
              ))}
            </div>
          )}
        </Section>
      </div>
      <Imported drafts={imported} waitingScores={scores.length} />
    </>
  );
}

const sydney = (at: Date) => at.toLocaleString("en-AU", { timeZone: "Australia/Sydney", dateStyle: "medium", timeStyle: "short" });
const draftName = (d: StatementDraftRow) => `${d.companyName} (${d.exchange}: ${d.code}): ${d.periods.join(", ")}`;

type CheckedFile = ReturnType<typeof checkStatementsFile>;

function checkDraft(body: string): { file: CheckedFile | null; problems: readonly string[] } {
  try {
    return { file: checkStatementsFile(body), problems: [] };
  } catch (error) {
    if (!(error instanceof StatementsImportError)) throw error;
    return { file: null, problems: error.problems.length ? error.problems : [error.message] };
  }
}

function Discard({ draft }: { draft: StatementDraftRow }) {
  return (
    <form action={discardStatementsDraftAction}>
      <input type="hidden" name="id" value={draft.id} />
      <button type="submit" className={QUIET_BUTTON} aria-label={`Discard ${draft.code} accounts`}>
        Discard
      </button>
    </form>
  );
}

/** Among several, each one's figures stay folded so the list can be read at a glance. */
function ReadyDraft({ draft, file: { file, statements, warnings }, folded }: { draft: StatementDraftRow; file: CheckedFile; folded: boolean }) {
  const figures = <PreviewTable code={draft.code} rows={preview(statements)} unitNote={`${file.currency}, in ${file.unit}`} />;
  return (
    <Approval
      tag="Import"
      title={draftName(draft)}
      label={`Import ${draft.code}`}
      doneLabel="Imported"
      doneText={`${draft.code} accounts imported. Ratios and valuations now use them.`}
      action={importStatementsDraftsAction}
      fields={{ id: draft.id }}
      other={<Discard draft={draft} />}
    >
      <p className="text-sm text-muted">
        From {draft.source}, {sydney(draft.createdAt)}. Source: {file.source.title}
        {file.source.url && (
          <>
            {" "}
            <a href={file.source.url} className="underline" target="_blank" rel="noreferrer">
              open the report
            </a>
          </>
        )}
      </p>
      {folded ? (
        <details className="w-full">
          <summary className="flex min-h-11 cursor-pointer items-center font-semibold text-accent">Check the figures</summary>
          {figures}
        </details>
      ) : (
        figures
      )}
      {warnings.length > 0 && (
        <div className="text-sm">
          <p className="font-medium">Worth checking against the report:</p>
          <ul className="mt-1 list-disc pl-5 text-muted">
            {warnings.map((w) => (
              <li key={w}>{w}</li>
            ))}
          </ul>
        </div>
      )}
    </Approval>
  );
}

/** Accounts that fail the checks can only be thrown away; Claude copies them again. */
function RefusedDraft({ draft, problems }: { draft: StatementDraftRow; problems: readonly string[] }) {
  return (
    <article aria-label={draftName(draft)} className="card flex flex-col items-start gap-2.5 p-4 text-[0.9375rem]">
      <Tag tone="attention">Refused</Tag>
      <h3 className="text-[1.0625rem] leading-snug font-semibold">{draftName(draft)}</h3>
      <p>Orion cannot import these accounts. Discard them, then ask Claude to copy the report again.</p>
      <ul className="list-disc pl-5 text-sm text-negative">
        {problems.map((p) => (
          <li key={p}>{p}</li>
        ))}
      </ul>
      <Discard draft={draft} />
    </article>
  );
}
