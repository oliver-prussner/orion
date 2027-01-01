import { z } from "zod";

/**
 * Structured analyst fields in a research file (issue #248, review I3): what
 * an analyst tracks beyond the prose, in a shape Orion can check, compare and
 * turn into alerts. Optional in the file so older files still import; the
 * import warns when a format 2 file leaves them out.
 */

const isoDate = z.iso.date({ message: "Use a date like 2026-12-16." });
const text = (max: number) => z.string().trim().min(1, "Must not be empty.").max(max);
const claimRef = z.string().regex(/^C\d{1,4}$/, "Claim refs look like C1, C2...");
const percent = z.string().regex(/^\d{1,3}(\.\d{1,4})?$/, "Give a percentage like 12.5 (no % sign).");
const decimal = z.string().regex(/^-?\d+(\.\d+)?$/, "Give a number like 1234.5, as text.");

export const WORRY_DIRECTIONS = ["falls", "rises", "falls_below", "rises_above"] as const;
export type WorryDirection = (typeof WORRY_DIRECTIONS)[number];
export const WORRY_LABELS: Record<WorryDirection, string> = {
  falls: "Worrying if it falls",
  rises: "Worrying if it rises",
  falls_below: "Worrying below",
  rises_above: "Worrying above",
};

/** A tracked figure as it reads on screen: "84,725 students", "87.98%", "US$2,100m", keeping the decimals the report gave. */
export function metricText(value: string, unit?: string): string {
  const [whole = "", decimals] = value.replace("-", "").split(".");
  const sign = value.startsWith("-") ? "\u2212" : "";
  const figure = `${whole.replace(/\B(?=(\d{3})+$)/g, ",")}${decimals ? `.${decimals}` : ""}`;
  if (!unit) return `${sign}${figure}`;
  const percent = /^(?:%|per ?cent\b)(.*)$/i.exec(unit);
  if (percent) return `${sign}${figure}%${percent[1]}`;
  const money = /^([A-Z]{0,3}[$£€¥])\s*(m|millions?|bn|b|billions?)\b(.*)$/i.exec(unit);
  if (money) return `${sign}${money[1]}${figure}${money[2]!.toLowerCase().startsWith("m") ? "m" : "bn"}${money[3]}`;
  return `${sign}${figure} ${unit}`;
}

export const MetricToTrackSchema = z
  .strictObject({
    /** e.g. "Receipts from customers", "Net debt to EBITDA". */
    name: text(120),
    /** Latest value as reported, with its unit and period. */
    latest: decimal.optional(),
    unit: text(40).optional(),
    period: text(40).optional(),
    worryIf: z.enum(WORRY_DIRECTIONS),
    /** Needed for falls_below / rises_above. */
    threshold: decimal.optional(),
    why: text(600),
    claimRef: claimRef.optional(),
  })
  .refine((m) => !(m.worryIf === "falls_below" || m.worryIf === "rises_above") || m.threshold !== undefined, { message: "Give the threshold for falls_below or rises_above.", path: ["threshold"] })
  .refine((m) => m.latest === undefined || m.period !== undefined, { message: "Say which period the latest value is for.", path: ["period"] });

export const CATALYST_DATE_CERTAINTY = ["confirmed", "expected"] as const;

export const AnalystCatalystSchema = z.strictObject({
  /** The date, or the first day of the expected month when only the month is known. */
  date: isoDate,
  certainty: z.enum(CATALYST_DATE_CERTAINTY),
  description: text(300),
  /** What would count as good or bad news on the day. */
  whatToWatch: text(600).optional(),
  claimRef: claimRef.optional(),
});

export const AnalystFieldsSchema = z.strictObject({
  metricsToTrack: z.array(MetricToTrackSchema).min(1, "List at least one metric to track.").max(15),
  catalysts: z.array(AnalystCatalystSchema).max(20),
  ownership: z.strictObject({
    /** Shares held by directors and management, as a percentage of shares on issue. */
    insiderPercent: percent.optional(),
    substantialHolders: z
      .array(z.strictObject({ holder: text(200), percent, asOf: isoDate, claimRef: claimRef.optional() }))
      .max(20),
    notes: text(1500).optional(),
    claimRefs: z.array(claimRef).max(20).default([]),
  }),
  incentives: z.strictObject({
    /** How management is paid: hurdles, measures, share-based pay; whether it rewards per-share value. */
    summary: text(2000),
    claimRefs: z.array(claimRef).max(20).default([]),
  }),
  variantPerception: z.strictObject({
    consensus: text(1500),
    orionView: text(1500),
    /** Why Orion's view could be right where the market's is wrong, and how it would show. */
    whyDifferent: text(2000),
    claimRefs: z.array(claimRef).max(20).default([]),
  }),
  /** How often bets of this kind work out, e.g. "most junior explorers never reach production". */
  baseRates: z
    .array(z.strictObject({ statement: text(600), claimRef: claimRef.optional() }))
    .max(10),
  preMortem: z.strictObject({
    /** Written as if the investment has already failed: what went wrong. */
    story: text(3000),
    earlyWarnings: z.array(text(300)).min(1, "List at least one early warning sign.").max(10),
  }),
});
export type AnalystFields = z.infer<typeof AnalystFieldsSchema>;

/** Every claim ref the analyst fields cite, with where, for the file's cross-checks. */
export function analystClaimRefs(a: AnalystFields): { ref: string; path: (string | number)[] }[] {
  const out: { ref: string; path: (string | number)[] }[] = [];
  const one = (ref: string | undefined, path: (string | number)[]) => ref && out.push({ ref, path });
  a.metricsToTrack.forEach((m, i) => one(m.claimRef, ["metricsToTrack", i, "claimRef"]));
  a.catalysts.forEach((c, i) => one(c.claimRef, ["catalysts", i, "claimRef"]));
  a.ownership.substantialHolders.forEach((h, i) => one(h.claimRef, ["ownership", "substantialHolders", i, "claimRef"]));
  for (const key of ["ownership", "incentives", "variantPerception"] as const) a[key].claimRefs.forEach((r, i) => one(r, [key, "claimRefs", i]));
  a.baseRates.forEach((b, i) => one(b.claimRef, ["baseRates", i, "claimRef"]));
  return out;
}

/** Catalysts dated on or after a day, soonest first. */
export function upcomingCatalysts(a: AnalystFields, from: string): AnalystFields["catalysts"] {
  return a.catalysts.filter((c) => c.date >= from).sort((x, y) => x.date.localeCompare(y.date));
}

export const ANALYST_FIELDS_INSTRUCTIONS = `"analyst" (an object after "sections") holds what you would track as an analyst, each item tied to claims where it rests on a source:
- "metricsToTrack": 1 to 15 metrics that would tell you early whether the thesis holds: { "name", "latest" (a number as text), "unit", "period" (a period token such as FY2026), "worryIf" ("falls", "rises", "falls_below" or "rises_above"), "threshold" (a number as text, required for falls_below and rises_above), "why", "claimRef" }.
- "catalysts": dated events that could move the value, such as results, permits, drill results or debt maturities: { "date" (YYYY-MM-DD; the first of the month when only the month is known), "certainty" ("confirmed" or "expected"), "description", "whatToWatch", "claimRef" }.
- "ownership": { "insiderPercent", "substantialHolders": [{ "holder", "percent", "asOf", "claimRef" }], "notes", "claimRefs" }.
- "incentives": { "summary" (how management is paid and whether it rewards value per share), "claimRefs" }.
- "variantPerception": { "consensus" (what the market seems to believe), "orionView", "whyDifferent", "claimRefs" }.
- "baseRates": how often bets of this kind work out, each { "statement", "claimRef" }.
- "preMortem": { "story" (written as if the investment has already failed), "earlyWarnings": [signs you would see first] }.
Percentages and numbers are text without % signs or thousands separators. Every claimRef must be a claim in the sections.`;
