import type { CurrencyCode, PlainDate } from "@/core/finance";

/**
 * The fields of a buy or sell ledger transaction read from a broker document,
 * before the security code is matched to the security master. Decimal values
 * are strings, as the database stores them.
 */
export interface TradeTransactionDraft {
  type: "buy" | "sell";
  /** Exchange code as printed by the broker, e.g. "VAS". */
  code: string;
  tradeDate: PlainDate;
  /** Null when the document does not show it (CommSec statements). */
  settlementDate: PlainDate | null;
  quantity: string;
  price: string;
  /** Units times price, before brokerage. */
  amount: string;
  /** Brokerage including GST. */
  fees: string;
  currency: CurrencyCode;
  /** Broker reference used to refuse duplicates across every import route. */
  externalReference: string;
}

/**
 * One reference per CommSec trade, whichever document it came from: contract
 * notes call it "CONFIRMATION NO", statements "CNote".
 */
export function commsecReference(confirmationNumber: string): string {
  return `commsec:${confirmationNumber}`;
}
