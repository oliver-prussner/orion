import { COVERAGE_TIER_LABELS, COVERAGE_TIERS, type Coverage } from "@/core/db/repositories/coverage";
import { setCoverageTierAction } from "./coverage-actions";

/** Coverage tier of a company (issue #253): what Orion spends data calls and AI time on. Plain form, no client JavaScript. */
export function CoverageLine({ securityId, coverage }: { securityId: string; coverage: Coverage }) {
  return (
    <form action={setCoverageTierAction} className="flex flex-wrap items-center gap-2 text-sm text-muted" aria-label="Coverage tier">
      <input type="hidden" name="securityId" value={securityId} />
      <span>
        Coverage: <span className="text-foreground">{COVERAGE_TIER_LABELS[coverage.tier]}</span> ({coverage.reason.toLowerCase()})
      </span>
      <label className="sr-only" htmlFor="coverage-tier">
        Coverage tier
      </label>
      <select id="coverage-tier" name="tier" defaultValue={coverage.pinned ? coverage.tier : "auto"} className="rounded border border-border bg-background px-1 py-0.5 text-sm">
        <option value="auto">Work it out</option>
        {COVERAGE_TIERS.map((t) => (
          <option key={t} value={t}>
            {COVERAGE_TIER_LABELS[t]}
          </option>
        ))}
      </select>
      <button type="submit" className="rounded border border-border px-2 py-0.5 text-xs">
        Set
      </button>
    </form>
  );
}
