import { ciksByListing } from "@/core/catalysts/look-dates";
import { InMemoryRawResponseStore, ProviderError } from "@/core/marketdata";

/** Reading US companies' filings from SEC while Claude waits (D-171, D-173): one request after the other, nothing stored, and no more asking once SEC says to slow down. */

export type SecCompanies = Parameters<typeof ciksByListing>[0];

/** SEC allows ten requests a second. */
const BETWEEN_MS = 120;

export interface SecReadingOptions {
  readonly secUserAgent: string | undefined;
  readonly fetchImpl?: typeof fetch;
  readonly wait?: (ms: number) => Promise<void>;
}

export interface SecReading {
  readonly sec: { readonly userAgent: string; readonly fetchImpl: typeof fetch | undefined; readonly store: InMemoryRawResponseStore };
  readonly paced: <T>(read: () => Promise<T>) => Promise<T>;
  /** Null when SEC does not have it or fails on it; a refusal still stops everything. */
  readonly optional: <T>(read: () => Promise<T>) => Promise<T | null>;
}

export interface SecProblem {
  readonly security: string;
  readonly problem: string;
}

/** Reads each company in turn; one that fails gives its reason and the others go on. */
export async function readEachUsCompany<T>(companies: SecCompanies, securities: readonly string[], options: SecReadingOptions, read: (security: string, cik: string, reading: SecReading) => Promise<T>): Promise<(T | SecProblem)[]> {
  const userAgent = options.secUserAgent;
  if (!userAgent) return securities.map((security) => ({ security, problem: "SEC could not be asked: its contact setting is missing." }));
  const wait = options.wait ?? ((ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)));
  const isRefusal = (error: ProviderError) => error.kind === "rate_limited" || error.kind === "unauthorised";
  const paced: SecReading["paced"] = async (ask) => {
    const value = await ask();
    await wait(BETWEEN_MS);
    return value;
  };
  const reading: SecReading = {
    sec: { userAgent, fetchImpl: options.fetchImpl, store: new InMemoryRawResponseStore() },
    paced,
    async optional(ask) {
      try {
        return await paced(ask);
      } catch (error) {
        if (!(error instanceof ProviderError) || isRefusal(error)) throw error;
        return null;
      }
    },
  };
  const ciks = ciksByListing(companies);
  const out: (T | SecProblem)[] = [];
  let refused = false;
  for (const security of securities) {
    const cik = ciks.get(security);
    if (!cik) out.push({ security, problem: "SEC's company list has no company with this ticker on this exchange. Only US filers can be read." });
    else if (refused) out.push({ security, problem: "SEC asked Orion to slow down. Try again in a few minutes." });
    else {
      try {
        out.push(await read(security, cik, reading));
      } catch (error) {
        if (!(error instanceof ProviderError)) throw error;
        refused ||= isRefusal(error);
        out.push({ security, problem: "SEC's filings of this company could not be read just now." });
      }
    }
  }
  return out;
}
