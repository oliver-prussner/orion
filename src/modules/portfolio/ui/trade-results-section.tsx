import type { SecurityRow } from "@/core/db/repositories/securities";
import { priceText, signedPercent, summariseTrades, TRADES_TO_JUDGE_SKILL, type PlainDate } from "@/core/finance";
import type { JudgedTrade } from "@/core/portfolio";
import { shortDate } from "@/lib/ui/dates";
import { Fold, SmallPrint } from "@/lib/ui/kit";
import { PhoneTable } from "@/lib/ui/phone-table";

const WHY: Record<string, string> = {
  too_new: "Too new to compare",
  no_price: "No share price since",
  no_index_price: "No index price that far back",
  no_rate: "No exchange rate",
};

/** Each buy and sell against the index since that day (D-195): did this decision help? */
export function TradeResultsSection({ trades, securities, currency, index, today }: { trades: readonly JudgedTrade[]; securities: Map<string, SecurityRow>; currency: string; index: string; today: PlainDate }) {
  const s = summariseTrades(trades.map((t) => t.result));
  const unmeasured = trades.length - s.judged;
  return (
    <div data-section="trade-results" className="flex flex-col gap-3">
      {s.judged === 0 ? (
        <p className="text-sm text-muted">No trade can be compared yet. Orion needs a close of the index fund on the day of the trade and one after it.</p>
      ) : (
        <div className="card p-4">
          <p className="text-[0.9375rem]">
            {s.better} of {s.judged} {s.judged === 1 ? "trade has" : "trades have"} done better than the {index} since. {s.judged === 1 ? "That is" : "Together they are"}{" "}
            <span className={s.ahead.isNegative() ? "text-negative" : undefined}>
              {priceText(s.ahead.abs(), currency)} {s.ahead.isNegative() ? "behind" : "ahead"}
            </span>
            .
          </p>
          {s.judged < TRADES_TO_JUDGE_SKILL && <p className="mt-1 text-sm text-muted">Too few to tell skill from luck. Look at the reasons, not only the score.</p>}
        </div>
      )}
      {unmeasured > 0 && s.judged > 0 && (
        <p className="text-sm text-muted">
          {unmeasured} more can&apos;t be compared, mostly because Orion&apos;s prices don&apos;t go back that far.
        </p>
      )}
      <Fold summary="Every trade">
        <PhoneTable
          label="Each trade against the index"
          columns={["Trade", "Helped by", "Shares since", "Index since"]}
          rows={trades.map((t) => {
            const r = t.result;
            const name = (
              <span key="name">
                {securities.get(t.securityId)?.ticker ?? "?"}
                <span className="block text-xs text-muted">
                  {t.side === "buy" ? "Bought" : "Sold"} {shortDate(t.date, today)}
                </span>
              </span>
            );
            if (r.status !== "measured") return { id: t.id, cells: [name, <span key="why" className="block min-w-32 text-left font-sans whitespace-normal text-muted">{WHY[r.why]}</span>, "–", "–"] };
            return {
              id: t.id,
              cells: [name, <span key="ahead" className={r.ahead.isNegative() ? "text-negative" : undefined}>{priceText(r.ahead, currency)}</span>, signedPercent(r.shares), signedPercent(r.index)],
              detail: (
                <p className="text-sm">
                  {priceText(t.money, currency)} {t.side === "buy" ? "paid" : "received"}, compared up to {shortDate(r.to, today)}, {r.withDividends ? "with dividends" : "before dividends on both sides"}.
                </p>
              ),
            };
          })}
        />
      </Fold>
      <SmallPrint summary="How each trade is judged">
        From the price of your trade, brokerage counted, against the index fund from that day&apos;s close. A buy is judged as if you had kept every share, and a sale by what the shares did after it: selling helped when they then did worse than the index. Before tax and franking credits.
      </SmallPrint>
    </div>
  );
}
