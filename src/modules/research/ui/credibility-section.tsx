import { fullDate } from "@/lib/ui/dates";
import { Fold } from "@/lib/ui/kit";
import { credibilityRepository, type ManagementPromise } from "@/core/db/repositories/credibility";
import type { getDb } from "@/core/db/server";
import { compareDates, credibility, type PlainDate } from "@/core/finance";
import { deletePromiseAction } from "./credibility-actions";
import { AddPromiseForm, ResolvePromiseForm } from "./credibility-forms";

type Db = ReturnType<typeof getDb>;

const OUTCOME_TEXT: Record<NonNullable<ManagementPromise["outcome"]>, string> = { delivered: "Delivered", partly: "Partly delivered", missed: "Missed" };

/** Management credibility ledger (issue #254, PRODUCT_SPEC §18): what management promised against what it delivered. */
export async function CredibilitySection({ db, userId, securityId, today }: { db: Db; userId: string; securityId: string; today: PlainDate }) {
  const promises = await credibilityRepository(db, userId).forSecurity(securityId);
  const c = credibility(promises, today);
  const pending = promises.filter((p) => p.outcome === null);
  const resolved = promises.filter((p) => p.outcome !== null);

  return (
    <section aria-labelledby="credibility" className="flex flex-col gap-3">
      <h2 id="credibility" className="text-lg font-semibold">
        Does management keep its word?
      </h2>
      <p className="text-sm text-muted">
        Record what management guided or promised and, when the date comes, what it delivered. The share of promises kept can be a thesis indicator
        (&ldquo;Management promises kept&rdquo;).
      </p>
      {c.resolved > 0 ? (
        <p className="text-sm">
          Promises kept: <span className="font-medium">{c.hitRatePercent!.toFixed(0)}%</span> of {c.resolved} resolved ({c.delivered} delivered, {c.partly} partly, {c.missed} missed); delivered in full on time:{" "}
          {c.onTimePercent!.toFixed(0)}%.{c.overdue > 0 ? ` ${c.overdue} past due with no outcome yet.` : ""}
        </p>
      ) : promises.length > 0 ? (
        <p className="text-sm">No outcomes recorded yet{c.overdue > 0 ? `; ${c.overdue} past due` : ""}.</p>
      ) : null}

      {pending.length > 0 && (
        <ul className="flex flex-col gap-3" aria-label="Open promises">
          {pending.map((p) => (
            <li key={p.id} className="card px-4 py-3 text-sm">
              <p>
                <span className="font-medium">{p.statement}</span> <span className="text-muted">({p.kind === "guidance" ? "guidance" : "milestone"}, said {fullDate(p.madeOn)}, due {fullDate(p.dueBy)}{compareDates(p.dueBy, today) < 0 ? ", past due" : ""})</span>
              </p>
              <p className="text-muted">
                Source: {p.sourceUrl ? <a className="underline" href={p.sourceUrl} rel="noreferrer" target="_blank">{p.sourceDescription}</a> : p.sourceDescription}
              </p>
              <div className="mt-2 flex flex-col gap-2">
                <ResolvePromiseForm id={p.id} statement={p.statement} />
                <form action={deletePromiseAction}>
                  <input type="hidden" name="id" value={p.id} />
                  <button type="submit" className="text-xs text-muted underline">
                    Delete (entered by mistake)
                  </button>
                </form>
              </div>
            </li>
          ))}
        </ul>
      )}

      {resolved.length > 0 && (
        <table className="text-sm" aria-label="Resolved promises">
          <thead>
            <tr className="text-left text-muted">
              <th className="py-1 pr-3 font-normal">Promise</th>
              <th className="py-1 pr-3 font-normal">Due</th>
              <th className="py-1 pr-3 font-normal">Outcome</th>
              <th className="py-1 pr-3 font-normal">Shown in</th>
            </tr>
          </thead>
          <tbody>
            {resolved.map((p) => (
              <tr key={p.id} className="border-t border-border">
                <td className="py-1 pr-3">{p.statement}</td>
                <td className="py-1 pr-3">{fullDate(p.dueBy)}</td>
                <td className="py-1 pr-3">
                  {OUTCOME_TEXT[p.outcome!]} on {fullDate(p.resolvedOn!)}
                  {p.resolutionNote ? ` (${p.resolutionNote})` : ""}
                </td>
                <td className="py-1 pr-3">{p.resolutionSource}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}

      <Fold summary="Record a promise">
        <AddPromiseForm securityId={securityId} />
      </Fold>
    </section>
  );
}
