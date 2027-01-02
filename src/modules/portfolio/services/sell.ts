import { toDecimal, type Decimal } from "@/core/finance";

const UNITS = /^\d{1,10}(\.\d{1,6})?$/;

/** Parses the number of shares typed on the sell page; null when left empty, which means all of them. */
export function parseSellUnits(raw: string | undefined): { units: Decimal } | { error: string } | null {
  const v = raw?.trim() ?? "";
  if (v === "") return null;
  if (!UNITS.test(v) || !toDecimal(v).greaterThan(0)) return { error: "Enter the shares as a plain number above zero, with no commas." };
  return { units: toDecimal(v) };
}
