/** Raised when valuation inputs cannot produce a meaningful answer. The message is shown to ollie. */
export class ValuationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ValuationError";
  }
}
