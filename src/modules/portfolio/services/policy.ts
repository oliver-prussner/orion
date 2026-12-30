import { z } from "zod";
import type { NewPolicyVersion } from "@/core/db/repositories/investment-policy";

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
  maxPositionPercent: percent("Most in one company", 100),
  maxSectorPercent: percent("Most in one sector", 100),
  maxSpeculativePercent: percent("Most in speculative ideas", 100),
  requiredReturnPercent: percent("Return a new idea must beat", 1000),
  // Optional fields (issue #252): absent or blank = Orion's default.
  bearCaseMaxAgeDays: z
    .string()
    .trim()
    .optional()
    .refine((v) => !v || (/^\d+$/.test(v) && Number(v) >= 7 && Number(v) <= 1095), "The oldest age for a case against must be whole days from 7 to 1095, or blank.")
    .transform((v) => (v ? Number(v) : null)),
  averagingDownFallPercent: z
    .string()
    .trim()
    .optional()
    .refine((v) => !v || (PLAIN.test(v) && Number(v) > 0 && Number(v) < 100), "Averaging-down fall % must be above 0 and below 100, or blank.")
    .transform((v) => (v ? v : null)),
  marginalTaxRatePercent: z
    .string()
    .trim()
    .optional()
    .refine((v) => !v || (PLAIN.test(v) && Number(v) >= 0 && Number(v) <= 60), "Marginal tax rate % must be from 0 to 60, or blank.")
    .transform((v) => (v ? v : null)),
  otherRules: optionalText(4000),
  changeSummary: z.string().trim().min(1, "Say what changed and why.").max(2000),
}) satisfies z.ZodType<NewPolicyVersion, unknown>;

// The portfolio-wide check and rule labels moved to the shared portfolio service (issue #236).
export { portfolioPolicyCheck, RULE_LABELS } from "@/core/portfolio";
