import { fullDate } from "@/lib/ui/dates";
import { Fold, Topic } from "@/lib/ui/kit";
import { PhoneTable } from "@/lib/ui/phone-table";
import { credibilityRepository, type ManagementPromise } from "@/core/db/repositories/credibility";
import type { getDb } from "@/core/db/server";
import { compareDates, credibility, promiseOverdue, resultDueBy, type PlainDate } from "@/core/finance";
import { deletePromiseAction, undoOutcomeAction } from "./credibility-actions";
import { AddPromiseForm, ResolvePromiseForm } from "./credibility-forms";

type Db = ReturnType<typeof getDb>;

const OUTCOME_TEXT: Record<NonNullable<ManagementPromise["outcome"]>, string> = { delivered: "Delivered", partly: "Partly delivered", missed: "Missed" };

/** Claude's notes end with the address of the page the result was read on. */
function noteAndLink(note: string | null): { note: string; url: string | null } {
  const url = note?.match(/(?:^|\s)(https:\/\/\S+)$/)?.[1] ?? null;
  return { note: url ? note!.slice(0, -url.length).trim() : (note ?? ""), url };
}

const dueText = (p: ManagementPromise, today: PlainDate) =>
  promiseOverdue(p, today) ? ", result not recorded yet" : compareDates(p.dueBy, today) < 0 ? `, result expected by ${fullDate(resultDueBy(p))}` : "";

/** Management credibility ledger (issue #254, PRODUCT_SPEC §18): what management promised against what it delivered. */
export async function CredibilitySection({ db, userId, securityId, today }: { db: Db; userId: string; securityId: string; today: PlainDate }) {
  const promises = await credibilityRepository(db, userId).forSecurity(securityId);
  const c = credibility(promises, today);
  const pending = promises.filter((p) => p.outcome === null);
  // Claude looks up what Claude recorded, so only ollie's own entries ask for an answer.
  const yours = pending.filter((p) => p.recordedBy !== "claude" && promiseOverdue(p, today)).length;
  const resolved = promises.filter((p) => p.outcome !== null);

  return (
    <Topic
      id="credibility"
      title="Does management keep its word?"
      waits={yours > 0}
      answer={
        yours > 0
          ? `${yours} ${yours === 1 ? "promise" : "promises"} you recorded ${yours === 1 ? "is" : "are"} past due. Say what was delivered`
          : c.resolved > 0
            ? `Kept ${c.hitRatePercent!.toFixed(0)}% of ${c.resolved} ${c.resolved === 1 ? "promise" : "promises"}`
            : promises.length > 0
              ? `${promises.length} ${promises.length === 1 ? "promise" : "promises"} not due yet`
              : "No promises recorded yet"
      }
    >
      <p className="text-sm text-muted">
        What management guided or promised and, when the date came, what it delivered. Claude records these with the company&apos;s own words, which Orion finds on the page
        itself, and Orion judges the numbers. You can add your own. The share of promises kept can be a check on your reasons
        (&ldquo;Management promises kept&rdquo;).
      </p>
      {c.resolved > 0 ? (
        <p className="text-sm">
          Promises kept: <span className="font-medium">{c.hitRatePercent!.toFixed(0)}%</span> of {c.resolved} resolved ({c.delivered} delivered, {c.partly} partly, {c.missed} missed); delivered in full on time:{" "}
          {c.onTimePercent!.toFixed(0)}%.{c.overdue > 0 ? ` ${c.overdue} should have a result by now, and Orion has none yet.` : ""}
        </p>
      ) : promises.length > 0 ? (
        <p className="text-sm">No outcomes recorded yet{c.overdue > 0 ? `; ${c.overdue} should have one by now` : ""}.</p>
      ) : null}

      {pending.length > 0 && (
        <ul className="flex flex-col gap-3" aria-label="Open promises">
          {pending.map((p) => (
            <li key={p.id} className="card px-4 py-3 text-sm">
              <p>
                <span className="font-medium">{p.statement}</span> <span className="text-muted">({p.kind === "guidance" ? "guidance" : "milestone"}, said {fullDate(p.madeOn)}, due {fullDate(p.dueBy)}{dueText(p, today)})</span>
              </p>
              <p className="text-muted">
                Source: {p.sourceUrl ? <a className="underline" href={p.sourceUrl} rel="noreferrer" target="_blank">{p.sourceDescription}</a> : p.sourceDescription}
                {p.recordedBy === "claude" ? " (recorded by Claude)" : ""}
              </p>
              <div className="mt-2 flex flex-col gap-2">
                <ResolvePromiseForm id={p.id} statement={p.statement} />
                <form action={deletePromiseAction}>
                  <input type="hidden" name="id" value={p.id} />
                  <button type="submit" className="tap text-xs text-muted underline">
                    Delete (entered by mistake)
                  </button>
                </form>
              </div>
            </li>
          ))}
        </ul>
      )}

      {resolved.length > 0 && (
        <PhoneTable
          label="Resolved promises"
          columns={["Promise", "Due", "Outcome", "Shown in"]}
          rows={resolved.map((p) => ({
            id: p.id,
            cells: [
              <span key="promise" className="block min-w-36">{p.statement}</span>,
              fullDate(p.dueBy),
              <span key="outcome" className="block min-w-44 text-left font-sans whitespace-normal">
                {OUTCOME_TEXT[p.outcome!]} on {fullDate(p.resolvedOn!)}
                {noteAndLink(p.resolutionNote).note ? `. ${noteAndLink(p.resolutionNote).note}` : ""}
              </span>,
              <div key="source" className="min-w-44 text-left font-sans whitespace-normal">
                {noteAndLink(p.resolutionNote).url ? (
                  <a className="underline" href={noteAndLink(p.resolutionNote).url!} rel="noreferrer" target="_blank">
                    {p.resolutionSource}
                  </a>
                ) : (
                  p.resolutionSource
                )}
                {p.outcomeBy === "claude" && (
                  <form action={undoOutcomeAction}>
                    <input type="hidden" name="id" value={p.id} />
                    <button type="submit" className="tap text-xs text-muted underline">
                      Recorded by Claude. Take it back
                    </button>
                  </form>
                )}
              </div>,
            ],
          }))}
        />
      )}

      <Fold summary="Record a promise">
        <AddPromiseForm securityId={securityId} />
      </Fold>
    </Topic>
  );
}
