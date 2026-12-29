import { exactPriceText, groupDigits, toDecimal, type Decimal, type IncomeView } from "@/core/finance";
import { shortDate } from "@/lib/ui/dates";

export interface MonthPayment {
  readonly id: string;
  readonly ticker: string;
  readonly cash: string;
  readonly declared: boolean;
  /** "Paid 30 Jan", or what is known when no pay date is published. */
  readonly when: string;
  /** How the amount was worked out and where it came from. */
  readonly working: string;
}

export interface MonthView {
  readonly month: string;
  /** One letter for the axis, and the whole name for reading. */
  readonly letter: string;
  readonly name: string;
  readonly total: string;
  /** Column heights, 0 to 100 of the best month. */
  readonly declared: number;
  readonly estimated: number;
  readonly payments: readonly MonthPayment[];
}

const NAMES = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
const units = (v: Decimal) => groupDigits(v, v.isInteger() ? 0 : 2);

/** The next year's dividends month by month, ready to draw. */
export function incomeMonths(view: Pick<IncomeView, "calendar" | "payments" | "asOf">, tickerOf: (id: string) => string): MonthView[] {
  const totals = view.calendar.map((m) => m.declared.plus(m.estimated));
  const best = totals.reduce((a, b) => (b.greaterThan(a) ? b : a), toDecimal(0));
  const height = (v: Decimal) => (best.isZero() ? 0 : v.div(best).times(100).toNumber());
  return view.calendar.map((m, i) => {
    const name = NAMES[Number(m.month.slice(5)) - 1]!;
    return {
      month: m.month,
      letter: name[0]!,
      name: `${name} ${m.month.slice(0, 4)}`,
      total: `$${groupDigits(totals[i]!, 0)}`,
      declared: height(m.declared),
      estimated: height(m.estimated),
      payments: view.payments
        .filter((p) => p.payDate.startsWith(m.month))
        .map((p) => ({
          id: `${p.securityId}-${p.exDate}-${p.basis}`,
          ticker: tickerOf(p.securityId),
          cash: `$${groupDigits(p.cash, 2)}`,
          declared: p.basis === "declared",
          when: p.payDateUnknown ? `Pay date not published. Goes ex-dividend ${shortDate(p.exDate, view.asOf)}` : `${p.basis === "declared" ? "Paid" : "About"} ${shortDate(p.payDate, view.asOf)}`,
          working: `${units(p.units)} units at ${exactPriceText(p.perShare, p.currency)}, ex-dividend ${shortDate(p.exDate, view.asOf)}. ${p.frankingCredit.isZero() ? "No franking credit" : `Franking credit $${groupDigits(p.frankingCredit, 2)}`}. ${p.source}.`,
        })),
    };
  });
}
