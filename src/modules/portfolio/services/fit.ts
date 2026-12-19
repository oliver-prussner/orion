import { toDecimal, type FitPosition } from "@/core/finance";
import type { AccountSnapshot, ExpectedReturnNow } from "@/core/portfolio";
import { countryOfExchange } from "./stress-test";

type SecurityInfo = { ticker: string; currency: string; exchangeCode: string; type?: string };

/** Priced holdings of the given accounts as portfolio-fit positions; unpriced ones are named separately. */
export function fitPositions(
  accounts: readonly AccountSnapshot[],
  securities: ReadonlyMap<string, SecurityInfo>,
  sectors: ReadonlyMap<string, string>,
  expected: ReadonlyMap<string, Pick<ExpectedReturnNow, "expectedReturn" | "riskTier">> = new Map(),
): { positions: FitPosition[]; unpriced: string[] } {
  const positions: FitPosition[] = [];
  const unpriced = new Set<string>();
  for (const account of accounts) {
    for (const h of account.valuation?.holdings ?? []) {
      const s = securities.get(h.securityId);
      if (!s || h.marketValue === null) {
        unpriced.add(s?.ticker ?? "Unknown");
        continue;
      }
      positions.push({
        securityId: h.securityId,
        label: s.ticker,
        value: h.marketValue,
        sector: sectors.get(h.securityId) ?? null,
        // Risk tier from the latest valuation (#192); unknown without one.
        speculative: expected.has(h.securityId) && expected.get(h.securityId)!.riskTier !== null ? expected.get(h.securityId)!.riskTier === "speculative" : null,
        fund: s.type === "etf",
        country: countryOfExchange(s.exchangeCode),
        currency: s.currency,
        expectedReturn: expected.get(h.securityId)?.expectedReturn ?? null,
      });
    }
  }
  return { positions, unpriced: [...unpriced].sort() };
}

const AMOUNT = /^\d+(\.\d{1,2})?$/;

/** Parses the amount typed on the fit page; null with a message when it is not a plain amount above zero. */
export function parseFitAmount(raw: string | undefined): { amount: ReturnType<typeof toDecimal> } | { error: string } | null {
  const v = raw?.trim() ?? "";
  if (v === "") return null;
  if (!AMOUNT.test(v) || !toDecimal(v).greaterThan(0)) return { error: "Enter the amount as a plain number above zero, with no $ or commas." };
  return { amount: toDecimal(v) };
}
