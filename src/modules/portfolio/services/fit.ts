import { toDecimal } from "@/core/finance";

const AMOUNT = /^\d+(\.\d{1,2})?$/;

/** Parses the amount typed on the fit page; null with a message when it is not a plain amount above zero. */
export function parseFitAmount(raw: string | undefined): { amount: ReturnType<typeof toDecimal> } | { error: string } | null {
  const v = raw?.trim() ?? "";
  if (v === "") return null;
  if (!AMOUNT.test(v) || !toDecimal(v).greaterThan(0)) return { error: "Enter the amount as a plain number above zero, with no $ or commas." };
  return { amount: toDecimal(v) };
}
