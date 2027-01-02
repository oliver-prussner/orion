import { fullDate } from "@/lib/ui/dates";
import { Fold, Topic } from "@/lib/ui/kit";
import { PhoneTable } from "@/lib/ui/phone-table";
import { cashFlowReportsRepository } from "@/core/db/repositories/cash-flows";
import { eventsRepository } from "@/core/db/repositories/events";
import { pricesRepository } from "@/core/db/repositories/prices";
import type { getDb } from "@/core/db/server";
import { addDays, type Decimal, type PlainDate } from "@/core/finance";
import { RAISE_ASSUMPTIONS, runwayView, waitingQuarterlyReport } from "../services/cash-flows";
import { deleteCashFlowReportAction } from "./cash-flow-actions";
import { CashFlowForm } from "./cash-flow-form";

type Db = ReturnType<typeof getDb>;

/** Whole units with thousands separators, from the decimal string (no float rounding). */
const money = (v: Decimal) => v.toFixed(0).replace(/\B(?=(\d{3})+(?!\d))/g, ",");
const quarters = (v: Decimal | null) => (v === null ? "no limit (no cash burnt)" : `${v.toFixed(1)} quarters`);

/** Cash runway and dilution from quarterly cash flow reports (Stage C, issue #198; PRODUCT_SPEC §19). */
export async function CashFlowSection({ db, userId, securityId, currency, today }: { db: Db; userId: string; securityId: string; currency: string; today: PlainDate }) {
  const [reports, closes, events] = await Promise.all([
    cashFlowReportsRepository(db, userId).list(securityId),
    pricesRepository(db).latestCloses([securityId], today),
    eventsRepository(db, userId).between(addDays(today, -400), today, [securityId]),
  ]);
  const close = closes.get(securityId) ?? null;
  const view = runwayView(reports, close);
  const waiting = waitingQuarterlyReport(events, reports, today);

  return (
    <Topic
      id="runway"
      title="Cash runway and dilution"
      waits={waiting !== null}
      answer={
        waiting
          ? "A newer quarterly report is ready to read"
          : !view
            ? "No quarterly cash report yet"
            : view.runway.quarters === null
              ? "Not burning cash"
              : `Cash for ${view.runway.quarters.toFixed(1)} more quarters`
      }
    >
      <p className="text-sm text-muted">How long the cash lasts, and what the next raise could cost holders, for explorers and early-stage companies. Orion reads the quarterly cash reports (Appendix 4C or 5B) of ASX companies you follow. You can also add one yourself.</p>
      {waiting && (
        <p role="note" className="rounded border border-border px-3 py-2 text-sm">
          A newer quarterly report arrived on {fullDate(waiting.occurredOn)}:{" "}
          {waiting.url ? (
            <a href={waiting.url} className="underline" rel="noreferrer" target="_blank">
              {waiting.title}
            </a>
          ) : (
            <span>{waiting.title}</span>
          )}
          . Read its PDF under &quot;Add a quarter&quot; to update the runway.
        </p>
      )}
      {view && (
        <div className="flex flex-col gap-1 text-sm">
          <p>
            Quarter ended {fullDate(view.latest.quarterEnded)}: burn {view.latest.currency} {money(view.runway.burn)}, funding {view.latest.currency} {money(view.runway.funding)}, runway{" "}
            <span className="font-medium">{quarters(view.runway.quarters)}</span>.
          </p>
          <p>
            At the average burn of the last {view.quartersAveraged} quarter{view.quartersAveraged === 1 ? "" : "s"} ({view.latest.currency} {money(view.averageBurn)}): {quarters(view.averageQuarters)}.
          </p>
          {view.dilution ? (
            <p>
              A raise of {view.latest.currency} {money(view.raise)} to fund {RAISE_ASSUMPTIONS.targetQuarters} quarters at a {RAISE_ASSUMPTIONS.discount.times(100).toFixed(0)}% discount (
              {view.dilution.issuePrice.toFixed(4)} a share) would issue {money(view.dilution.newShares)} shares:{" "}
              <span className="font-medium">{view.dilution.dilution.times(100).toFixed(1)}% dilution</span>. This is an estimate, not company guidance.
            </p>
          ) : (
            <p className="text-muted">{view.dilutionNote}</p>
          )}
        </div>
      )}
      {reports.length > 0 && (
        <PhoneTable
          label="Saved quarterly cash flow reports"
          columns={["Quarter ended", "Cash", "Operating", "Investing", "Report", "Source", <span key="actions" className="sr-only">Actions</span>]}
          rows={reports.map((r) => ({
            id: r.id,
            cells: [
              <span key="quarter" className="whitespace-nowrap">{fullDate(r.quarterEnded)}</span>,
              money(r.cash),
              money(r.operating),
              money(r.investing),
              <span key="report" className="font-sans">Appendix {r.form}</span>,
              <span key="source" className="block min-w-44 text-left font-sans whitespace-normal">
                {r.sourceUrl ? (
                  <a href={r.sourceUrl} className="underline" rel="noreferrer" target="_blank">
                    {r.sourceDescription}
                  </a>
                ) : (
                  r.sourceDescription
                )}
              </span>,
              <form key="delete" action={deleteCashFlowReportAction}>
                <input type="hidden" name="id" value={r.id} />
                <button type="submit" className="tap font-sans text-xs underline" aria-label={`Delete the quarter ended ${fullDate(r.quarterEnded)}`}>
                  Delete
                </button>
              </form>,
            ],
          }))}
        />
      )}
      <Fold summary="Add a quarter">
        <CashFlowForm securityId={securityId} currency={currency} />
      </Fold>
    </Topic>
  );
}
