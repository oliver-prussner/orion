import { z } from "zod";
import { ManualEntryError, resolveSecurity, type ManualEntryDeps } from "./manual-entry";

/** Form input: an ASX code, or blank to remove the benchmark. The name is only needed for a code Orion does not know yet. */
export const BenchmarkInput = z.object({
  accountId: z.uuid(),
  code: z
    .string()
    .trim()
    .toUpperCase()
    .regex(/^([A-Z0-9]{3,6})?$/, "Use an ASX code of 3 to 6 letters or digits, or leave it blank."),
  name: z
    .string()
    .trim()
    .max(120)
    .transform((v) => (v === "" ? undefined : v)),
});
export type BenchmarkInput = z.infer<typeof BenchmarkInput>;

/**
 * Sets the account's benchmark for beta and tracking error. The nightly price
 * sync then loads its prices with the holdings. Returns a plain-language message.
 */
export async function setAccountBenchmark(deps: ManualEntryDeps, userId: string, input: BenchmarkInput): Promise<string> {
  const securityId = input.code ? await resolveSecurity(deps, userId, input.code, input.name) : null;
  const saved = await deps.portfolio.setBenchmark(input.accountId, securityId);
  if (!saved) throw new ManualEntryError("Account not found.");
  return input.code ? `Benchmark set to ${input.code}. Its prices load with the nightly price sync.` : "Benchmark removed.";
}
