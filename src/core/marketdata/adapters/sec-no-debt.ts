/**
 * A US company without borrowings usually says nothing about them: no line, no
 * zero. Its return on capital then went missing, which hid the companies with
 * the cleanest balance sheets (D-145). Silence counts as "none" only when
 * nothing else in the year's accounts points to debt.
 */
import { toDecimal, type Decimal } from "@/core/finance";

export interface DebtFact {
  readonly tag: string;
  /** Missing for a balance on a date. */
  readonly start?: string;
  readonly end: string;
  readonly val: number;
}

const DEBT = /Debt|Notes(Payable|AndLoans)|LoansPayable|LoansFrom|Loans?Bank|LineOfCredit|LinesOfCredit|Borrowing|CommercialPaper|SeniorNotes|LongTermNotes|BankOverdraft/;
/** Debt others owe the company, what it could borrow but has not, and the cost of arranging a facility. */
const NOT_OWED = /Securities|AvailableForSale|HeldToMaturity|Tax|Receivable|Capacity|IssuanceCost|FinancingCosts|Unamortized|Allowance|Investment|BadDebt|DoubtfulDebt|CommitmentFee/;
const INTEREST = /^Interest(Expense|Paid|CostsIncurred|AndDebtExpense)/;
/** A small charge for keeping an unused facility open is not a sign of debt. */
const SMALL_INTEREST = "0.001";
const SMALL_FLOW = "0.01";

/** `facts` are the company's US dollar figures for one year: balances at its end, and flows over it. */
export function saysNoBorrowings(facts: Iterable<DebtFact>, totalAssets: Decimal): boolean {
  if (!totalAssets.greaterThan(0)) return false;
  for (const f of facts) {
    if (f.val === 0) continue;
    const share = toDecimal(String(f.val)).abs().dividedBy(totalAssets);
    if (INTEREST.test(f.tag)) {
      if (f.start !== undefined && share.greaterThan(SMALL_INTEREST)) return false;
      continue;
    }
    if (!DEBT.test(f.tag) || NOT_OWED.test(f.tag)) continue;
    if (f.start === undefined || share.greaterThan(SMALL_FLOW)) return false;
  }
  return true;
}
