import type { UniverseRepository } from "@/core/db/repositories/universe";
import { plainDate, type PlainDate } from "@/core/finance";
import { failsHalvesToTry, type FailsHalf } from "@/core/marketdata";
import { PermanentJobError, type JobHandler } from "../runner";

export const SYNC_ROUGH_PRICES_JOB = "sync-rough-prices";

/**
 * Daily job (D-156): the newest close of every US company, from the file SEC
 * publishes twice a month. Two to six weeks late, so only for noticing that a
 * company Claude passed over has come down in price. Most days have no new file.
 */
export function syncRoughPricesHandler(deps: {
  fetchCloses: (half: FailsHalf) => Promise<ReadonlyMap<string, { close: string; on: PlainDate }> | null>;
  universe: Pick<UniverseRepository, "latestCloseDay" | "saveCloses">;
}): JobHandler {
  return async (ctx) => {
    const payload = ctx.job.payload as { day?: unknown } | null;
    if (typeof payload?.day !== "string") throw new PermanentJobError("sync-rough-prices payload needs a day (YYYY-MM-DD)");
    const readTo = await deps.universe.latestCloseDay();
    for (const half of failsHalvesToTry(plainDate(payload.day), readTo)) {
      const closes = await deps.fetchCloses(half);
      if (closes) return { file: half, prices: closes.size, companies: await deps.universe.saveCloses(closes) };
    }
    return { readTo, skipped: "SEC has published no newer file." };
  };
}
