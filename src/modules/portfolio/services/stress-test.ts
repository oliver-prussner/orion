import { foreignMoveForBaseMove, toDecimal, type CurrencyCode, type Decimal, type Scenario } from "@/core/finance";

export { countryOfExchange, stressHoldings } from "@/core/portfolio";

/** Moves typed as percentages, e.g. "-20" or "12.5"; blank means none. Null when invalid. */
function percentInput(value: string | undefined): Decimal | null | undefined {
  if (value === undefined || value.trim() === "") return undefined;
  if (!/^-?\d{1,3}(\.\d{1,2})?$/.test(value.trim())) return null;
  const fraction = toDecimal(value.trim()).div(100);
  return fraction.lessThan(-1) || fraction.greaterThan(5) ? null : fraction;
}

export interface CustomScenarioInput {
  au?: string;
  us?: string;
  other?: string;
  /** Move in the base currency against every other currency, in percent. */
  base?: string;
}

/** A scenario from the custom form, or an error message. */
export function customScenario(input: CustomScenarioInput, baseCurrency: CurrencyCode, foreign: readonly string[]): Scenario | { error: string } {
  const au = percentInput(input.au);
  const us = percentInput(input.us);
  const other = percentInput(input.other);
  const base = percentInput(input.base);
  if (au === null || us === null || other === null || base === null) return { error: "Enter each move as a percentage between -100 and 500, e.g. -20." };
  if (base !== undefined && !base.greaterThan(-1)) return { error: `The ${baseCurrency} move must be above -100%.` };
  const markets: Record<string, Decimal> = {};
  if (au) markets.AU = au;
  if (us) markets.US = us;
  return {
    id: "custom",
    name: "Your scenario",
    description: "The moves you entered.",
    markets,
    otherMarkets: other ?? undefined,
    currencies: base ? Object.fromEntries(foreign.map((c) => [c, foreignMoveForBaseMove(base)])) : undefined,
  };
}
