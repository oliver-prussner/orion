import { COVERAGE_TIER_LABELS, COVERAGE_TIERS, type Coverage } from "@/core/db/repositories/coverage";
import { setCoverageTierAction } from "./coverage-actions";

/** Coverage tier of a company (issue #253): what Orion spends data calls and AI time on. Plain form, no client JavaScript. */
export function CoverageLine({ securityId, coverage }: { securityId: string; coverage: Coverage }) {
  return (
    <form action={setCoverageTierAction} className="flex flex-col gap-3 text-sm text-muted" aria-label="Coverage tier">
      <input type="hidden" name="securityId" value={securityId} />
      <p>
        Coverage: <span className="text-foreground">{COVERAGE_TIER_LABELS[coverage.tier]}</span> ({coverage.reason.toLowerCase()})
      </p>
      <label className="sr-only" htmlFor="coverage-tier">
        Coverage tier
      </label>
      <span className="flex gap-2">
      <select id="coverage-tier" name="tier" defaultValue={coverage.pinned ? coverage.tier : "auto"} className="min-w-0 flex-1 rounded border border-border bg-background text-base sm:max-w-80">
        <option value="auto">Work it out</option>
        {COVERAGE_TIERS.map((t) => (
          <option key={t} value={t}>
            {COVERAGE_TIER_LABELS[t]}
          </option>
        ))}
      </select>
      <button type="submit" className="shrink-0 rounded border border-border px-4 font-semibold text-foreground">
        Set
      </button>
      </span>
    </form>
  );
}
