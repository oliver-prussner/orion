import Link from "next/link";
import { connection } from "next/server";
import { Suspense } from "react";
import { requireUserDb } from "@/core/auth/require-user-db";
import { scoreDraftsRepository } from "@/core/db/repositories/score-drafts";
import { statementDraftsRepository, type StatementDraftRow } from "@/core/db/repositories/statement-drafts";
import { Empty, Fold, PageTitle, Section } from "@/lib/ui/kit";
import { LoadingScreen } from "@/lib/ui/loading-screen";
import { StatementsImportForm, StatementsTemplateForm } from "./statements-forms";
import { AccountsWaiting, sydneyTime } from "./statements-waiting";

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
        {names(batch)}, on {sydneyTime(latest)} (Sydney time). Ratios and valuations now use them.
        {drafts.length > batch.length && ` ${drafts.length} files imported in the last week.`}
      </p>
      {waitingScores > 0 && (
        <p className="mt-1.5">
          Next:{" "}
          <Link href="/research/waiting#score-drafts" className="tap underline">
            save the {waitingScores} score {waitingScores === 1 ? "proposal" : "proposals"} waiting for you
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
  return (
    <>
      <div id="drafts" className="scroll-mt-4">
        <Section title="Waiting for you">
          {drafts.length === 0 ? (
            <Empty>Nothing is waiting to be imported. Accounts Claude copies for you appear here.</Empty>
          ) : (
            <AccountsWaiting drafts={drafts} />
          )}
        </Section>
      </div>
      <Imported drafts={imported} waitingScores={scores.length} />
    </>
  );
}
