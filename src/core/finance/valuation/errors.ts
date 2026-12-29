/** Raised when valuation inputs cannot produce a meaningful answer. The message is shown to ollie. */
export class ValuationError extends Error {
  /** Reverse DCF only: the price is higher, or lower, than the value at every assumption the message names. */
  readonly priceBeyond: "above" | "below" | null;

  constructor(message: string, priceBeyond: "above" | "below" | null = null) {
    super(message);
    this.name = "ValuationError";
    this.priceBeyond = priceBeyond;
  }
}
