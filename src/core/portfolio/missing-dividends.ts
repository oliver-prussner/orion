import { corporateActionsRepository } from "@/core/db/repositories/corporate-actions";
import { portfolioRepository, type NewTransaction } from "@/core/db/repositories/portfolio";
import { currency, frankingCreditFor, missingLedgerEntries, Rounding, toDecimal, type Decimal, type PlainDate } from "@/core/finance";
import { portfolioSnapshot, type PortfolioDatabase, type PortfolioSnapshot } from "./snapshot";

/** A dividend a provider reported while an account held the shares, with no matching ledger entry (issue #170, D-061). */
export interface MissingDividend {
  /** Names this dividend in this account, for the form and to stop it being recorded twice. */
  readonly key: string;
  readonly accountId: string;
  readonly accountName: string;
  readonly securityId: string;
  readonly ticker: string;
  readonly currency: string;
  readonly exDate: PlainDate;
  readonly payDate: PlainDate;
  /** Units held at the end of the day before the ex-date. */
  readonly units: Decimal;
  readonly perShare: Decimal;
  /** Units x cash per share, to the cent. */
  readonly cash: Decimal;
  /** Null when the provider gives no franked percentage. */
  readonly frankingPercent: Decimal | null;
  readonly frankingCredit: Decimal | null;
}

/** Ledger reference of a dividend recorded from the list, unique within an account. */
export const RECORDED_DIVIDEND_PREFIX = "dividend:";

/**
 * Dividends that look missing and can be worked out in full: in the account's
 * own currency, with a pay date. Foreign ones are left to be entered from the
 * statement, since the exchange rate and tax withheld are not known here.
 */
export async function loadMissingDividends(db: PortfolioDatabase, userId: string, asOf: PlainDate, given?: PortfolioSnapshot): Promise<MissingDividend[]> {
  const snapshot = given ?? (await portfolioSnapshot(db, userId, asOf));
  const traded = [...new Set(snapshot.accounts.flatMap((a) => a.events.flatMap((e) => ("securityId" in e && e.securityId ? [e.securityId] : []))))];
  const actions = (await corporateActionsRepository(db).listForSecurities(traded)).filter((a) => a.type === "dividend");
  const found: MissingDividend[] = [];
  for (const { account, ledger, events } of snapshot.accounts) {
    if (!ledger) continue;
    for (const { action, unitsHeld, expectedAmount } of missingLedgerEntries(currency(account.baseCurrency), events, actions, asOf)) {
      if (!expectedAmount || !action.payDate || !action.amount || action.currency !== account.baseCurrency) continue;
      const cash = expectedAmount.toDecimalPlaces(2, Rounding.halfUp);
      if (cash.isZero()) continue;
      found.push({
        key: `${account.id}:${action.securityId}:${action.exDate}`,
        accountId: account.id,
        accountName: account.name,
        securityId: action.securityId,
        ticker: snapshot.securities.get(action.securityId)?.ticker ?? "?",
        currency: account.baseCurrency,
        exDate: action.exDate,
        payDate: action.payDate,
        units: unitsHeld,
        perShare: action.amount,
        cash,
        frankingPercent: action.frankingPercent,
        frankingCredit: action.frankingPercent ? frankingCreditFor(cash, action.frankingPercent).toDecimalPlaces(2, Rounding.halfUp) : null,
      });
    }
  }
  return found.sort((a, b) => a.payDate.localeCompare(b.payDate) || a.ticker.localeCompare(b.ticker));
}

/**
 * Records the chosen dividends in the ledger, all or none. The figures are
 * worked out again here, so only the choice comes from the page; one recorded
 * in the meantime is no longer missing and is skipped.
 */
export async function recordMissingDividends(db: PortfolioDatabase, userId: string, asOf: PlainDate, keys: readonly string[]): Promise<number> {
  const chosen = new Set(keys);
  const rows = (await loadMissingDividends(db, userId, asOf))
    .filter((d) => chosen.has(d.key))
    .map(
      (d): NewTransaction => ({
        accountId: d.accountId,
        type: "dividend",
        tradeDate: d.payDate,
        exDate: d.exDate,
        securityId: d.securityId,
        currency: d.currency,
        amount: d.cash.toFixed(2),
        frankingPercent: d.frankingPercent?.toFixed() ?? null,
        frankingCredit: d.frankingCredit?.toFixed(2) ?? null,
        externalReference: `${RECORDED_DIVIDEND_PREFIX}${d.securityId}:${d.exDate}`,
        notes: `Worked out by Orion: ${d.units.toFixed()} units x ${d.currency} ${d.perShare.toFixed()} a share (EODHD). Not from a dividend statement.`,
      }),
    );
  if (rows.length === 0) return 0;
  return (await portfolioRepository(db, userId).addTransactions(rows, "missing dividends")).length;
}

/** What was recorded from the list since a time, so the page can say what the button did. */
export async function recentlyRecordedDividends(db: PortfolioDatabase, userId: string, snapshot: PortfolioSnapshot, since: Date): Promise<{ count: number; cash: { currency: string; amount: Decimal }[] }> {
  const repo = portfolioRepository(db, userId);
  const rows = (await Promise.all(snapshot.accounts.map((a) => repo.listTransactions(a.account.id)))).flat();
  const recorded = rows.filter((r) => r.externalReference?.startsWith(RECORDED_DIVIDEND_PREFIX) && r.createdAt >= since);
  const totals = new Map<string, Decimal>();
  for (const r of recorded) totals.set(r.currency, (totals.get(r.currency) ?? toDecimal(0)).plus(r.amount ?? "0"));
  return { count: recorded.length, cash: [...totals].map(([c, amount]) => ({ currency: c, amount })) };
}
