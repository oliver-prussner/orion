import type { JobHandler } from "../runner";

export const COMPRESS_RAW_RESPONSES_JOB = "compress-raw-responses";
/** Bodies last received longer ago than this are compressed. */
export const RAW_COMPRESS_AFTER_DAYS = 30;
/** Rows compressed per run, to keep each run short. */
export const RAW_COMPRESS_PER_RUN = 100;

/**
 * Daily job (issue #257): gzip-compresses raw provider bodies older than a
 * month (D-210). Nothing is deleted; readers decompress transparently. Safe to repeat.
 */
export function compressRawResponsesHandler(deps: { compress: (before: Date, limit: number) => Promise<number>; now?: () => Date }): JobHandler {
  return async (ctx) => {
    const before = new Date((deps.now?.() ?? new Date()).getTime() - RAW_COMPRESS_AFTER_DAYS * 24 * 60 * 60 * 1000);
    const compressed = await ctx.step("compress", () => deps.compress(before, RAW_COMPRESS_PER_RUN));
    return { before: before.toISOString(), compressed };
  };
}
