import { z } from "zod";
import { checkPolicy, type PolicyLimits, type PolicyPosition, type PolicyRuleResult } from "@/core/finance";
import type { NewPolicyVersion } from "@/core/db/repositories/investment-policy";
import type { AccountSnapshot } from "@/core/portfolio";

const PLAIN = /^\d+(\.\d+)?$/;

const percent = (label: string, max: number) =>
  z
    .string()
    .trim()
    .refine((v) => v === "" || (PLAIN.test(v) && Number(v) > 0 && Number(v) <= max), `${label} must be a number above 0 and at most ${max}, or blank.`)
    .transform((v) => (v === "" ? null : v));

const optionalText = (max: number) =>
  z
    .string()
    .trim()
    .max(max, `Use at most ${max} characters.`)
    .transform((v) => (v === "" ? null : v));

/** Form input for a new policy version. Blank limits mean "no limit". */
export const PolicyInput = z.object({
  goals: z.string().trim().min(1, "Say what the money is for.").max(2000, "Keep goals under 2,000 characters."),
  horizonYears: z
    .string()
    .trim()
    .refine((v) => v === "" || (/^\d+$/.test(v) && Number(v) >= 1 && Number(v) <= 100), "Horizon must be whole years from 1 to 100, or blank.")
    .transform((v) => (v === "" ? null : Number(v))),
  maxPositionPercent: percent("Largest position %", 100),
  maxSectorPercent: percent("Largest sector %", 100),
  maxSpeculativePercent: percent("Speculative ideas %", 100),
  requiredReturnPercent: percent("Required return %", 1000),
  // Optional fields (issue #252): absent or blank = Orion's default.
  bearCaseMaxAgeDays: z
    .string()
    .trim()
    .optional()
    .refine((v) => !v || (/^\d+$/.test(v) && Number(v) >= 7 && Number(v) <= 1095), "Bear case age must be whole days from 7 to 1095, or blank.")
    .transform((v) => (v ? Number(v) : null)),
  averagingDownFallPercent: z
    .string()
    .trim()
    .optional()
    .refine((v) => !v || (PLAIN.test(v) && Number(v) > 0 && Number(v) < 100), "Averaging-down fall % must be above 0 and below 100, or blank.")
    .transform((v) => (v ? v : null)),
  otherRules: optionalText(4000),
  changeSummary: z.string().trim().min(1, "Say what changed and why.").max(2000),
}) satisfies z.ZodType<NewPolicyVersion, unknown>;

export const RULE_LABELS: Record<PolicyRuleResult["rule"], string> = {
  max_position: "Largest position",
  max_sector: "Largest sector",
  max_speculative: "Speculative ideas combined",
};

type SecurityInfo = { ticker: string; type?: string };

/**
 * The policy check for the whole portfolio: every healthy account with the given
 * base currency, a security held in several accounts counted once. Unpriced
 * holdings are left out and named.
 */
export function portfolioPolicyCheck(
  limits: PolicyLimits,
  accounts: readonly AccountSnapshot[],
  securities: ReadonlyMap<string, SecurityInfo>,
  sectors: ReadonlyMap<string, string>,
  speculative: ReadonlyMap<string, boolean> = new Map(),
): { results: PolicyRuleResult[]; unpriced: string[] } {
  const positions: PolicyPosition[] = [];
  const unpriced = new Set<string>();
  for (const account of accounts) {
    for (const h of account.valuation?.holdings ?? []) {
      const label = securities.get(h.securityId)?.ticker ?? "Unknown";
      if (h.marketValue === null) {
        unpriced.add(label);
        continue;
      }
      positions.push({
        securityId: h.securityId,
        label,
        value: h.marketValue,
        sector: sectors.get(h.securityId) ?? null,
        speculative: speculative.get(h.securityId) ?? null,
        fund: securities.get(h.securityId)?.type === "etf",
      });
    }
  }
  return { results: checkPolicy(limits, positions), unpriced: [...unpriced].sort() };
}
