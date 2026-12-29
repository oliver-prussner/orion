import type { StatementDraftRow } from "@/core/db/repositories/statement-drafts";
import { checkStatementsFile, StatementsImportError } from "@/core/statements";
import { Approval } from "@/lib/ui/approval";
import { Tag } from "@/lib/ui/kit";
import { preview } from "../services/statements-preview";
import { QUIET_BUTTON } from "./field";
import { discardStatementsDraftAction, importStatementsDraftsAction } from "./statements-actions";
import { ImportAll } from "./statements-import-all";
import { PreviewTable } from "./statements-preview-table";

export const sydneyTime = (at: Date) => at.toLocaleString("en-AU", { timeZone: "Australia/Sydney", dateStyle: "medium", timeStyle: "short" });
const draftName = (d: StatementDraftRow) => `${d.companyName} (${d.exchange}: ${d.code}): ${d.periods.join(", ")}`;

/** Accounts copied from annual reports: one press for all that pass Orion's checks, or one at a time. */
export function AccountsWaiting({ drafts, folded = false }: { drafts: readonly StatementDraftRow[]; /** Several single cards wait under one line, on a screen that holds other things too. */ folded?: boolean }) {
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
          {folded ? (
            <details>
              <summary className="flex min-h-11 items-center px-1 font-semibold">Check or import them one at a time</summary>
              {cards}
            </details>
          ) : (
            cards
          )}
        </ImportAll>
      ) : (
        cards
      )}
      {refused.map(({ draft, check }) => (
        <RefusedDraft key={draft.id} draft={draft} problems={check.problems} />
      ))}
    </div>
  );
}

export type CheckedFile = ReturnType<typeof checkStatementsFile>;

export function checkDraft(body: string): { file: CheckedFile | null; problems: readonly string[] } {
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
function ReadyDraft({ draft, file, folded }: { draft: StatementDraftRow; file: CheckedFile; folded: boolean }) {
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
      <AccountsToCheck draft={draft} file={file} folded={folded} />
    </Approval>
  );
}

/** Where copied accounts came from, their figures, and what looks odd in them. */
export function AccountsToCheck({ draft, file: { file, statements, warnings }, folded }: { draft: StatementDraftRow; file: CheckedFile; folded: boolean }) {
  const figures = <PreviewTable code={draft.code} rows={preview(statements)} unitNote={`${file.currency}, in ${file.unit}`} />;
  return (
    <>
      <p className="text-sm text-muted">
        From {draft.source}, {sydneyTime(draft.createdAt)}. Source: {file.source.title}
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
    </>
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
