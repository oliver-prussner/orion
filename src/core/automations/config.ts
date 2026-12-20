import { z } from "zod";
import { currency, toDecimal, type AlertRule } from "@/core/finance";

/**
 * Rule settings stored in `automations.config`, validated at the boundary
 * (CLAUDE.md §5). Decimals are kept as strings so they store exactly.
 */

const decimalString = (label: string) =>
  z
    .string()
    .trim()
    .regex(/^\d+(\.\d+)?$/, `${label} must be a plain number such as 12.5`);

/** Compares a validated decimal string; false (not a throw) for text the regex already rejected. */
function test(v: string, check: (d: ReturnType<typeof toDecimal>) => boolean): boolean {
  try {
    return check(toDecimal(v));
  } catch {
    return false;
  }
}

/** Percent as typed by ollie ("5" = 5%), stored as a fraction string ("0.05"). */
const percent = (label: string, max: number) =>
  decimalString(label).refine((v) => test(v, (d) => d.gt(0) && d.lte(max)), `${label} must be above 0 and at most ${max}%`);

export const priceThresholdConfig = z.object({
  direction: z.enum(["above", "below"]),
  level: decimalString("Price level").refine((v) => test(v, (d) => d.gt(0)), "Price level must be above zero"),
  currency: z.string().length(3).transform((c, ctx) => {
    try {
      return currency(c.toUpperCase());
    } catch {
      ctx.addIssue({ code: "custom", message: `Unknown currency ${c}` });
      return z.NEVER;
    }
  }),
});

export const priceMoveConfig = z.object({
  /** Percent, e.g. "5" for 5%. */
  thresholdPercent: percent("Move threshold", 100),
  lookbackDays: z.coerce.number().int().min(1).max(366),
});

export const marginOfSafetyConfig = z.object({
  /** Percent, e.g. "25" for 25%. */
  minMarginPercent: decimalString("Margin of safety").refine((v) => test(v, (d) => d.lt(100)), "Margin of safety must be below 100%"),
  /** What the price is compared with: the latest valuation's base case, or the buy-below price (D-041). Older rules have none: intrinsic value. */
  basis: z.enum(["intrinsic_value", "buy_below"], { message: "Choose intrinsic value or the buy-below price" }).default("intrinsic_value"),
});

export const portfolioSummaryConfig = z.object({}).strict();

export const catalystReminderConfig = z.object({
  /** Remind this many days ahead (0 = on the day). */
  daysBefore: z.coerce.number({ message: "Days ahead must be a whole number" }).int("Days ahead must be a whole number").min(0, "Days ahead must be 0 to 90").max(90, "Days ahead must be 0 to 90"),
});

export const eventsConfig = z.object({
  /** Look back this many days for events that happened (1 to 30). */
  lookbackDays: z.coerce.number({ message: "Days back must be a whole number" }).int("Days back must be a whole number").min(1, "Days back must be 1 to 30").max(30, "Days back must be 1 to 30"),
  /** Only events that triage rates material (issue #201): takeovers, raisings, results, guidance, price sensitive, or touching a kill criterion. */
  materialOnly: z.preprocess((v) => v === true || v === "true" || v === "on", z.boolean()),
});

export type EventsConfig = z.infer<typeof eventsConfig>;

/** Broken-pillar alerts (#191) have no settings: a pillar breaks when one of its indicators fails. */
export const thesisBrokenConfig = z.object({}).strict();

export type CatalystReminderConfig = z.infer<typeof catalystReminderConfig>;

export type PriceThresholdConfig = z.infer<typeof priceThresholdConfig>;
export type PriceMoveConfig = z.infer<typeof priceMoveConfig>;
export type MarginOfSafetyConfig = z.infer<typeof marginOfSafetyConfig>;

export class AutomationConfigError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "AutomationConfigError";
  }
}

function parse<T>(schema: z.ZodType<T>, config: unknown): T {
  const result = schema.safeParse(config);
  if (!result.success) throw new AutomationConfigError(result.error.issues.map((i) => i.message).join("; "));
  return result.data;
}

const hundred = toDecimal(100);

/** Turns a stored config into the finance library's rule for the kind. */
export function ruleFor(kind: "price_threshold" | "price_move" | "margin_of_safety", config: unknown): AlertRule {
  switch (kind) {
    case "price_threshold": {
      const c = parse(priceThresholdConfig, config);
      return { kind, direction: c.direction, level: toDecimal(c.level), currency: c.currency };
    }
    case "price_move": {
      const c = parse(priceMoveConfig, config);
      return { kind, threshold: toDecimal(c.thresholdPercent).dividedBy(hundred), lookbackDays: c.lookbackDays };
    }
    case "margin_of_safety": {
      const c = parse(marginOfSafetyConfig, config);
      return { kind, minMargin: toDecimal(c.minMarginPercent).dividedBy(hundred), basis: c.basis };
    }
  }
}

/** Validates a config for storage; returns the normalised object. */
export function validateConfig(kind: "price_threshold" | "price_move" | "margin_of_safety" | "portfolio_summary" | "catalyst_reminder" | "thesis_broken" | "events" | "bias_review" | "risk_signals", config: unknown): Record<string, unknown> {
  switch (kind) {
    case "price_threshold":
      return parse(priceThresholdConfig, config);
    case "price_move":
      return parse(priceMoveConfig, config);
    case "margin_of_safety":
      return parse(marginOfSafetyConfig, config);
    case "portfolio_summary":
      return parse(portfolioSummaryConfig, config);
    case "catalyst_reminder":
      return parse(catalystReminderConfig, config);
    case "thesis_broken":
      return parse(thesisBrokenConfig, config);
    case "events":
      return parse(eventsConfig, config);
    case "bias_review":
    case "risk_signals":
      return {};
  }
}
