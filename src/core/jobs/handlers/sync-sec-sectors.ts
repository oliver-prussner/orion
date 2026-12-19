import type { SectorFillTarget, SectorsRepository } from "@/core/db/repositories/sectors";
import { ProviderError, sectorForSic, type ProviderResult, type SecIndustry } from "@/core/marketdata";
import type { JobHandler } from "../runner";

export const SYNC_SEC_SECTORS_JOB = "sync-sec-sectors";
/** Companies looked up per run. Most reuse the response the filings job stored, so this rarely costs SEC calls. */
export const SECTORS_CALLS_PER_RUN = 40;

type Outcome =
  | { status: "set"; sic: string; sector: string; users: number }
  | { status: "no_match"; sic: string | null }
  | { status: "failed"; reason: string };

/** The source recorded on a sector filled from SEC: the SIC code and its name, at most 100 characters. */
export function secSectorSource(industry: SecIndustry): string {
  return `SEC SIC ${industry.sic}${industry.description ? ` (${industry.description})` : ""}`.slice(0, 100);
}

/**
 * Daily job (issue #187): US securities a user follows that have no sector get
 * one from the company's SEC industry (SIC) code. A sector set by hand or by an
 * import is never replaced, and ollie can change a filled one at any time. Uses
 * the CIK the statements job stored; securities without one wait for it.
 */
export function syncSecSectorsHandler(deps: {
  targets: () => Promise<SectorFillTarget[]>;
  fetchIndustry: (cik: string) => Promise<ProviderResult<SecIndustry | null>>;
  sectorsFor: (userId: string) => Pick<SectorsRepository, "fillMissing">;
  callsPerRun?: number;
}): JobHandler {
  return async (ctx) => {
    const byCik = new Map<string, SectorFillTarget[]>();
    for (const t of await deps.targets()) byCik.set(t.symbol, [...(byCik.get(t.symbol) ?? []), t]);
    const budget = deps.callsPerRun ?? SECTORS_CALLS_PER_RUN;
    const results: Record<string, Outcome> = {};
    for (const [cik, targets] of [...byCik].slice(0, budget)) {
      results[cik] = await ctx.step(cik, async (): Promise<Outcome> => {
        let industry: SecIndustry | null;
        try {
          industry = (await deps.fetchIndustry(cik)).data;
        } catch (error) {
          if (!(error instanceof ProviderError)) throw error;
          return { status: "failed", reason: error.kind };
        }
        const sector = industry ? sectorForSic(industry.sic) : null;
        if (!industry || !sector) return { status: "no_match", sic: industry?.sic ?? null };
        const byUser = new Map<string, string[]>();
        for (const t of targets) byUser.set(t.userId, [...(byUser.get(t.userId) ?? []), t.securityId]);
        for (const [userId, securityIds] of byUser) {
          await deps.sectorsFor(userId).fillMissing(
            securityIds.map((securityId) => ({ securityId, sector })),
            secSectorSource(industry),
            "system",
          );
        }
        return { status: "set", sic: industry.sic, sector, users: byUser.size };
      });
      const r = results[cik];
      if (r?.status === "failed" && r.reason === "rate_limited") break;
    }
    return { companies: byCik.size, checked: Object.keys(results).length, results };
  };
}
