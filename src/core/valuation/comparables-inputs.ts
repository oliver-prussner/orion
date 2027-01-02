import { z } from "zod";
import {
  isCurrencyCode,
  plainDate,
  valueByComparables,
  type ComparablePeer,
  type ComparablesResult,
  type ComparableTarget,
  type CurrencyCode,
} from "@/core/finance";

/**
 * The stored input snapshot of one comparables valuation version (issue #91):
 * the target's and every peer's figures, prices and the reason each peer was
 * chosen, as plain decimal strings. Running `runComparables` on the same
 * snapshot always gives the same outputs, so a version can be reproduced
 * exactly even after the peer set or the statements change.
 */

const decimalString = z
  .string()
  .trim()
  .regex(/^[+-]?(\d+(\.\d*)?|\.\d+)([eE][+-]?\d+)?$/, "Use a plain number.");
const currencyCode = z.string().refine(isCurrencyCode, "Unknown currency code.");

const companySchema = z.object({
  companyId: z.string().min(1).max(64),
  /** Shown in tables, e.g. "ASX:BHP". */
  label: z.string().trim().min(1).max(40),
  fiscalPeriod: z.string().trim().max(20),
  periodEnd: z.iso.date(),
  months: z.number().int().min(1).max(24),
  currency: currencyCode,
  unit: decimalString,
  sharesOutstanding: decimalString,
  debt: decimalString,
  cash: decimalString,
  /** Minority interests and redeemable preferred shares (D-150); versions saved earlier have none. */
  otherClaims: decimalString.optional(),
  revenue: decimalString.nullable(),
  ebitda: decimalString.nullable(),
  ebit: decimalString.nullable(),
  netIncome: decimalString.nullable(),
  bookEquity: decimalString.nullable(),
  freeCashFlow: decimalString.nullable(),
  /** Where the figures came from, e.g. "sec_edgar FY2025". */
  source: z.string().max(200).default(""),
});

const priceSchema = z.object({ price: decimalString, priceCurrency: currencyCode, priceDate: z.iso.date() });

export const comparablesInputsSchema = z.object({
  format: z.literal(1),
  /** Set when Claude chose the peers (D-199); absent for ollie's own peer set. */
  madeBy: z.literal("claude").optional(),
  target: companySchema.extend({ price: decimalString.nullable(), priceCurrency: currencyCode.nullable(), priceDate: z.iso.date().nullable() }),
  peers: z.array(companySchema.extend(priceSchema.shape).extend({ reason: z.string().trim().min(1).max(300) })).max(20),
  /** Peers in the peer set that could not be used at all (no statements or no price), with why. */
  unavailable: z.array(z.object({ label: z.string().max(40), reason: z.string().max(300) })).max(20).default([]),
});

export type ComparablesInputs = z.infer<typeof comparablesInputsSchema>;
export type ComparablesCompanyInput = z.infer<typeof companySchema>;

export function parseComparablesInputs(value: unknown): ComparablesInputs {
  return comparablesInputsSchema.parse(value);
}

function toCompany(c: ComparablesCompanyInput) {
  return {
    companyId: c.companyId,
    periodEnd: plainDate(c.periodEnd),
    months: c.months,
    currency: c.currency as CurrencyCode,
    unit: c.unit,
    sharesOutstanding: c.sharesOutstanding,
    debt: c.debt,
    cash: c.cash,
    otherClaims: c.otherClaims ?? "0",
    revenue: c.revenue,
    ebitda: c.ebitda,
    ebit: c.ebit,
    netIncome: c.netIncome,
    bookEquity: c.bookEquity,
    freeCashFlow: c.freeCashFlow,
  };
}

/** Runs the finance library on a snapshot. Throws ValuationError on unusable inputs. */
export function runComparables(inputs: ComparablesInputs): ComparablesResult {
  const t = inputs.target;
  const target: ComparableTarget = {
    ...toCompany(t),
    ...(t.price !== null ? { price: t.price, priceCurrency: (t.priceCurrency ?? t.currency) as CurrencyCode } : {}),
  };
  const peers: ComparablePeer[] = inputs.peers.map((p) => ({ ...toCompany(p), price: p.price, priceCurrency: p.priceCurrency as CurrencyCode }));
  return valueByComparables(target, peers);
}

/** Plain JSON of a result (decimals as strings), for storage and display. */
export function comparablesResultJson(result: ComparablesResult): Record<string, unknown> {
  return JSON.parse(JSON.stringify(result, (_key, value: unknown) => (value instanceof Map ? Object.fromEntries(value) : value))) as Record<string, unknown>;
}
