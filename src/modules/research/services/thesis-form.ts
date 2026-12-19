import { toDecimal } from "@/core/finance";
import { randomUUID } from "node:crypto";
import { INDICATOR_ID, PillarsSchema, thesisMetric, type ThesisPillar } from "@/core/theses/structure";

/** Pillars and indicators the thesis form offers (the store allows more). */
export const FORM_PILLARS = 3;
export const FORM_INDICATORS = 2;

const PLAIN = /^-?\d+(\.\d+)?$/;

/** Flat form values for one indicator; `kind` is "", "manual" or a metric code. */
export interface IndicatorFields {
  /** The indicator's stable id; empty for a new one (a UUID is made when saved). */
  id: string;
  label: string;
  kind: string;
  comparator: string;
  threshold: string;
}
export interface PillarFields {
  title: string;
  killCriteria: string;
  indicators: IndicatorFields[];
}

const get = (form: ReadonlyMap<string, string>, name: string) => (form.get(name) ?? "").trim();

/**
 * Reads the thesis form's pillar fields (p1_title, p1_kill, p1i1_id, p1i1_label,
 * p1i1_kind, p1i1_cmp, p1i1_threshold...). An indicator keeps the id it came
 * with (hidden field), so its check history carries into the new version; a new
 * one gets a fresh UUID (`newId`, injectable for tests). A pillar with no title is skipped; an indicator
 * with no type is skipped. Ratio thresholds are typed as percentages and stored
 * as fractions. Returns a plain message for the first problem.
 */
export function pillarsFromForm(form: ReadonlyMap<string, string>, newId: () => string = randomUUID): { pillars: ThesisPillar[] } | { error: string } {
  const pillars: ThesisPillar[] = [];
  for (let p = 1; p <= FORM_PILLARS; p++) {
    const title = get(form, `p${p}_title`);
    const killCriteria = get(form, `p${p}_kill`);
    if (!title) {
      if (killCriteria) return { error: `Pillar ${p} has kill criteria but no title.` };
      continue;
    }
    if (!killCriteria) return { error: `Pillar ${p}: say what would make you give it up (kill criteria).` };
    const indicators: ThesisPillar["indicators"] = [];
    for (let i = 1; i <= FORM_INDICATORS; i++) {
      const k = `p${p}i${i}`;
      const kind = get(form, `${k}_kind`);
      if (!kind) continue;
      const label = get(form, `${k}_label`);
      if (!label) return { error: `Pillar ${p}, indicator ${i}: give it a short name.` };
      const given = get(form, `${k}_id`);
      const key = INDICATOR_ID.test(given) ? given : newId();
      if (kind === "manual") {
        indicators.push({ key, kind: "manual", label });
        continue;
      }
      const metric = thesisMetric(kind);
      if (!metric) return { error: `Pillar ${p}, indicator ${i}: choose a metric from the list.` };
      const comparator = get(form, `${k}_cmp`);
      if (comparator !== "at_least" && comparator !== "at_most") return { error: `Pillar ${p}, indicator ${i}: choose at least or at most.` };
      const raw = get(form, `${k}_threshold`);
      if (!PLAIN.test(raw)) return { error: `Pillar ${p}, indicator ${i}: the threshold must be a plain number${metric.measure === "ratio" ? " (a percentage)" : ""}.` };
      const threshold = metric.measure === "ratio" ? toDecimal(raw).dividedBy(100).toString() : toDecimal(raw).toString();
      indicators.push({ key, kind: "metric", label, metric: metric.code, comparator, threshold });
    }
    pillars.push({ title, killCriteria, indicators });
  }
  const checked = PillarsSchema.safeParse(pillars);
  if (!checked.success) return { error: checked.error.issues.some((i) => i.message.includes("own id")) ? "Two indicators have the same id; reload the page and try again." : "Keep titles under 200 characters and kill criteria under 2,000." };
  return { pillars: checked.data };
}

/** The current thesis's pillars as form values, so a new version starts from them. */
export function pillarsToFields(pillars: readonly ThesisPillar[]): PillarFields[] {
  return Array.from({ length: FORM_PILLARS }, (_, p) => {
    const pillar = pillars[p];
    return {
      title: pillar?.title ?? "",
      killCriteria: pillar?.killCriteria ?? "",
      indicators: Array.from({ length: FORM_INDICATORS }, (_, i) => {
        const ind = pillar?.indicators[i];
        if (!ind) return { id: "", label: "", kind: "", comparator: "at_least", threshold: "" };
        if (ind.kind === "manual") return { id: ind.key, label: ind.label, kind: "manual", comparator: "at_least", threshold: "" };
        const ratio = thesisMetric(ind.metric)?.measure === "ratio";
        return { id: ind.key, label: ind.label, kind: ind.metric, comparator: ind.comparator, threshold: ratio ? toDecimal(ind.threshold).times(100).toString() : ind.threshold };
      }),
    };
  });
}
