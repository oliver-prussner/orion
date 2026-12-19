import type { TransactionRow } from "@/core/db/repositories/portfolio";
import { money, plainDate, toDecimal, type LedgerEvent } from "@/core/finance";

/**
 * Turns stored transactions (numeric columns arrive as strings) into the
 * finance library's ledger events. Rows must already be in ledger order.
 * The database's shape checks guarantee the fields each type needs; missing
 * ones still fail loudly here rather than becoming zero.
 */
export function toLedgerEvents(rows: readonly TransactionRow[]): LedgerEvent[] {
  return rows.map((row) => {
    const need = (value: string | null, field: string): string => {
      if (value === null) throw new Error(`Transaction ${row.id} (${row.type}) has no ${field}`);
      return value;
    };
    const base = { id: row.id, date: plainDate(row.tradeDate), fxRate: row.fxRate ? toDecimal(row.fxRate) : null };
    const cash = (value: string | null, field = "amount") => money(need(value, field), row.currency);
    const security = () => need(row.securityId, "security");
    switch (row.type) {
      case "buy":
      case "sell":
        return { ...base, type: row.type, securityId: security(), quantity: toDecimal(need(row.quantity, "quantity")), amount: cash(row.amount), fees: cash(row.fees, "fees") };
      case "deposit":
      case "withdrawal":
      case "interest":
      case "fee":
        return { ...base, type: row.type, amount: cash(row.amount), securityId: row.securityId };
      case "dividend":
        return {
          ...base,
          type: "dividend",
          securityId: security(),
          amount: cash(row.amount),
          frankingCredit: row.frankingCredit ? cash(row.frankingCredit) : null,
          withholdingTax: row.withholdingTax ? cash(row.withholdingTax) : null,
          exDate: row.exDate ? plainDate(row.exDate) : null,
        };
      case "split":
        return { ...base, type: "split", securityId: security(), from: toDecimal(need(row.splitFrom, "split_from")), to: toDecimal(need(row.splitTo, "split_to")) };
      case "takeover":
        return {
          ...base,
          type: "takeover",
          securityId: security(),
          quantity: toDecimal(need(row.quantity, "quantity")),
          newSecurityId: need(row.relatedSecurityId, "related security"),
          newQuantity: toDecimal(need(row.relatedQuantity, "related quantity")),
          cash: row.amount ? cash(row.amount) : null,
          // `price` on a takeover is the market value of each share received (needed with cash; lets scrip-only parcels be tested for roll-over).
          newMarketValue: row.price ? money(toDecimal(row.price).times(need(row.relatedQuantity, "related quantity")), row.currency) : null,
        };
      case "capital_return":
        return { ...base, type: "capital_return", securityId: security(), amount: cash(row.amount) };
      case "rights_sale":
        return { ...base, type: "rights_sale", securityId: security(), amount: cash(row.amount) };
      case "demerger":
        return {
          ...base,
          type: "demerger",
          securityId: security(),
          newSecurityId: need(row.relatedSecurityId, "related security"),
          newQuantity: toDecimal(need(row.relatedQuantity, "related quantity")),
          costBaseShare: toDecimal(need(row.costBasePercent, "cost base percent")).dividedBy(100),
          rollover: row.demergerRollover ?? true,
        };
    }
  });
}
