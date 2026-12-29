import type { JournalRepository, ThesisRow } from "@/core/db/repositories/journal";
import type { ThesisChecksRepository } from "@/core/db/repositories/thesis-checks";
import { thesisState, type ThesisState } from "./health";

/**
 * The current thesis of each security with its health (issue #191), for the
 * screens that show holdings and watchlists and for the broken-pillar alert.
 * Theses without pillars come back with a null health.
 */

export interface CurrentThesis {
  readonly thesis: ThesisRow;
  readonly state: ThesisState;
}

export async function currentThesisStates(
  deps: { journal: Pick<JournalRepository, "currentTheses">; checks: Pick<ThesisChecksRepository, "latest"> },
  securityIds?: readonly string[],
): Promise<Map<string, CurrentThesis>> {
  const current = await deps.journal.currentTheses(securityIds);
  const latest = await deps.checks.latest([...current.values()].map((t) => t.id));
  const out = new Map<string, CurrentThesis>();
  for (const [securityId, thesis] of current) out.set(securityId, { thesis, state: thesisState(thesis.pillars, latest.get(thesis.id)) });
  return out;
}

/** Plain words for the broken parts of a thesis: each broken pillar with its failed indicators. */
export function brokenSummary(state: ThesisState): string[] {
  return state.pillars
    .filter((p) => p.health === "broken")
    .map((p) => {
      const failed = p.indicators
        .filter((i) => i.status === "fail")
        .map((i) => (i.check?.value ? `${i.indicator.label} (${i.check.value}${i.check.period ? `, ${i.check.period}` : ""})` : i.indicator.label));
      return `${p.pillar.title}: ${failed.join(", ")} failed. You said give it up if: ${p.pillar.killCriteria}`;
    });
}
