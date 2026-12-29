/**
 * Marks a share count from a foreign company's annual report to SEC (form
 * 20-F). It counts ordinary shares, while the share traded in New York can be
 * a depositary share standing for several of them, or part of one. SEC's
 * figures do not give the ratio, so Orion must not multiply the two.
 */
export const FOREIGN_SHARE_LABEL = "Diluted weighted average ordinary shares (foreign company, 20-F)";

export const FOREIGN_SHARE_REASON =
  "It is a foreign company, and one share traded in the US may stand for several ordinary shares or part of one, which is what its accounts count.";

/** True when the share count for the year ending `periodEnd` came from a 20-F. */
export function countsForeignShares(statements: readonly { readonly periodEnd: string; readonly lineItems: readonly { readonly label?: string }[] }[], periodEnd: string): boolean {
  return statements.some((s) => s.periodEnd === periodEnd && s.lineItems.some((l) => l.label === FOREIGN_SHARE_LABEL));
}
