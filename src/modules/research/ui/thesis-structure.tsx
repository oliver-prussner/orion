import { toDecimal } from "@/core/finance";
import type { ThesisState } from "@/core/theses/health";
import { thesisMetric, type ThesisIndicator } from "@/core/theses/structure";
import { ManualCheckForm } from "./journal-forms";

const HEALTH: Record<string, string> = { intact: "Intact", watch: "Watch", broken: "Broken" };
const STATUS: Record<string, string> = { pass: "holds", fail: "fails", unknown: "not checked yet" };

/** An indicator's threshold in words. */
export function indicatorRule(ind: Extract<ThesisIndicator, { kind: "metric" }>): string {
  const metric = thesisMetric(ind.metric);
  const t = metric?.measure === "ratio" ? `${toDecimal(ind.threshold).times(100).toString()}%` : metric?.measure === "percent" ? `${ind.threshold}%` : ind.threshold;
  return `${metric?.label ?? ind.metric} ${ind.comparator === "at_least" ? "at least" : "at most"} ${t}`;
}

function shown(ind: ThesisIndicator, value: string | null): string {
  if (value === null || ind.kind !== "metric") return "";
  const measure = thesisMetric(ind.metric)?.measure;
  if (measure === "ratio") return `${toDecimal(value).times(100).toDecimalPlaces(1).toString()}%`;
  return measure === "percent" ? `${toDecimal(value).toDecimalPlaces(2).toString()}%` : toDecimal(value).toDecimalPlaces(2).toString();
}

/** The current thesis's pillars with each indicator's latest status and the thesis health (issue #191). */
export function ThesisStructure({ thesisId, state, sellConditions }: { thesisId: string; state: ThesisState; sellConditions: string | null }) {
  return (
    <div className="flex flex-col gap-3 text-sm">
      {sellConditions && (
        <p className="whitespace-pre-wrap">
          <span className="font-medium">When I would sell: </span>
          {sellConditions}
        </p>
      )}
      {state.health && (
        <p>
          <span className="font-medium">Thesis health: </span>
          <span className={state.health === "broken" ? "text-red-600 dark:text-red-400" : undefined}>{HEALTH[state.health]}</span>
        </p>
      )}
      {state.pillars.map((p, i) => (
        <div key={i} className="rounded border border-border p-3">
          <p className="font-medium">
            {p.pillar.title} <span className={p.health === "broken" ? "text-red-600 dark:text-red-400" : "text-muted"}>({HEALTH[p.health]})</span>
          </p>
          <p className="text-muted">Kill criteria: {p.pillar.killCriteria}</p>
          {p.indicators.length === 0 ? (
            <p className="text-muted">No indicators: Orion cannot watch this pillar.</p>
          ) : (
            <ul className="mt-2 flex flex-col gap-2">
              {p.indicators.map(({ indicator, status, check }) => (
                <li key={indicator.key}>
                  <span className={status === "fail" ? "text-red-600 dark:text-red-400" : undefined}>
                    {indicator.label}: {STATUS[status]}
                  </span>
                  <span className="text-muted">
                    {indicator.kind === "metric" ? ` · ${indicatorRule(indicator)}` : " · your own check"}
                    {check ? ` · ${shown(indicator, check.value)}${check.period ? ` (${check.period})` : ""} checked ${check.checkedAt.toISOString().slice(0, 10)}` : ""}
                    {check?.note ? ` · ${check.note}` : ""}
                  </span>
                  {indicator.kind === "manual" && <ManualCheckForm thesisId={thesisId} indicatorKey={indicator.key} label={indicator.label} />}
                </li>
              ))}
            </ul>
          )}
        </div>
      ))}
    </div>
  );
}
