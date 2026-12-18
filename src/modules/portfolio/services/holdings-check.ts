import type { PortfolioRepository } from "@/core/db/repositories/portfolio";
import type { SecurityMasterRepository } from "@/core/db/repositories/securities";
import { currency, holdingsFromParcels, replayLedger, toDecimal, type Decimal, type PlainDate } from "@/core/finance";
import type { CommsecHoldings } from "../import/commsec-holdings-csv";
import { toLedgerEvents } from "@/core/portfolio";

/**
 * Compares the broker's holdings on a date with what Orion's ledger gives for
 * the same date (issue #31). Reads only; nothing is changed. Unit differences
 * mean a missing or wrong transaction. Average cost is shown for information:
 * CommSec's "Purchase $" may treat brokerage and corporate actions differently
 * from Orion's tax cost base, so a cost difference alone is not an error.
 */

export interface HoldingComparison {
  code: string;
  brokerUnits: Decimal | null;
  orionUnits: Decimal | null;
  brokerAverageCost: Decimal | null;
  orionAverageCost: Decimal | null;
  status: "match" | "units_differ" | "only_at_broker" | "only_in_orion";
}

export interface HoldingsCheck {
  asOf: PlainDate;
  rows: HoldingComparison[];
  allUnitsMatch: boolean;
}

export async function checkHoldings(
  deps: { portfolio: PortfolioRepository; securities: SecurityMasterRepository },
  accountId: string,
  broker: CommsecHoldings,
): Promise<HoldingsCheck> {
  const account = await deps.portfolio.getAccount(accountId);
  if (!account) throw new Error("Account not found.");
  const rows = (await deps.portfolio.listTransactions(accountId)).filter((t) => t.tradeDate <= broker.asOf);
  // A LedgerError here (for example a sell of units never bought) propagates to the caller to show.
  const ledger = replayLedger(currency(account.baseCurrency), toLedgerEvents(rows));
  const orion = holdingsFromParcels(ledger.parcels);
  const tickers = await deps.securities.findByIds(orion.map((h) => h.securityId));

  const brokerByCode = new Map<string, { units: Decimal; cost: Decimal }>();
  for (const h of broker.holdings) {
    const prev = brokerByCode.get(h.code);
    // The same code on both registers: add units, weight the average price.
    const units = (prev?.units ?? toDecimal(0)).plus(h.units);
    const cost = (prev ? prev.units.times(prev.cost) : toDecimal(0)).plus(h.units.times(h.purchasePrice));
    brokerByCode.set(h.code, { units, cost: units.isZero() ? toDecimal(0) : cost.dividedBy(units) });
  }
  const orionByCode = new Map(
    orion.map((h) => [tickers.get(h.securityId)?.ticker ?? h.securityId, { units: h.quantity, cost: h.costBase.dividedBy(h.quantity) }]),
  );

  const codes = [...new Set([...brokerByCode.keys(), ...orionByCode.keys()])].sort();
  const result = codes.map((code): HoldingComparison => {
    const b = brokerByCode.get(code);
    const o = orionByCode.get(code);
    const status = !o ? "only_at_broker" : !b ? "only_in_orion" : b.units.equals(o.units) ? "match" : "units_differ";
    return {
      code,
      brokerUnits: b?.units ?? null,
      orionUnits: o?.units ?? null,
      brokerAverageCost: b?.cost ?? null,
      orionAverageCost: o?.cost ?? null,
      status,
    };
  });
  return { asOf: broker.asOf, rows: result, allUnitsMatch: result.every((r) => r.status === "match") };
}
