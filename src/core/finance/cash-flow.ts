import { toDecimal, type Decimal } from "./decimal";
import type { StandardLineCode } from "./statement-lines";

type CashLines = Readonly<Partial<Record<StandardLineCode, Decimal>>>;

/**
 * Money put into assets that last (D-095): property, plant and equipment, plus
 * what was paid for software, capitalised development, mine properties and the
 * like where the report shows it. Both are stored as positive payments (see
 * statement-lines.ts; statement checks reject a negative figure). Null when the
 * report gives no capital expenditure, or a figure is negative: which way it
 * was meant is never guessed.
 */
export function capitalSpending(lines: CashLines): Decimal | null {
  const { capital_expenditure: capex, other_capital_expenditure: other } = lines;
  if (!capex || capex.isNegative() || other?.isNegative()) return null;
  return capex.plus(other ?? toDecimal(0));
}

/** Free cash flow = net cash from operating activities - capital spending. The one definition for the whole platform. */
export function freeCashFlow(lines: CashLines): Decimal | null {
  const spending = capitalSpending(lines);
  return lines.operating_cash_flow && spending ? lines.operating_cash_flow.minus(spending) : null;
}

const PAYMENT = /^(payments?|purchases?|expenditure|cash paid|investments?) (for|of|on|in|to acquire)\b/i;
const LASTING = /intangible|software|capitali[sz]ed|mine propert|mine development|deferred stripping|deferred waste/i;

/**
 * Whether a cash flow line kept only as reported is a payment for lasting
 * assets other than property, plant and equipment, going by its printed label.
 * Exploration counts only when the report says it was capitalised: exploration
 * charged to profit is already inside operating cash flow.
 */
export function isOtherCapitalSpending(label: string): boolean {
  return PAYMENT.test(label.trim()) && LASTING.test(label) && !/business|subsidiar|proceeds|borrowing|interest/i.test(label);
}
