import { addDays, type PlainDate } from "@/core/finance";
import { fetchSecNames } from "@/core/marketdata";
import { listingKey, type FirstLook } from "./first-looks";
import { readEachUsCompany, type SecCompanies, type SecReadingOptions } from "./sec-reading";

/**
 * A company that changed its ticker looks new. SEC keeps its former names, so
 * a look saved under a ticker SEC no longer lists is found by name (D-178).
 */

const LEGAL_WORDS = /\b(the|inc|incorporated|corp|corporation|co|company|companies|ltd|limited|plc|llc|lp|nv|sa|ag|se|group|holdings?|new|de|class [a-c]|common stock)\b/g;
const words = (name: string) => name.toLowerCase().replace(/&/g, " and ").replace(/\/.*$/, "").replace(/['’.]/g, "").replace(/[^a-z0-9 ]+/g, " ").replace(LEGAL_WORDS, " ").trim().split(/\s+/).filter(Boolean);

/** The same but for legal words, or one the other's first words, two at least: "Helix Energy" and "Helix Energy Solutions Group Inc". */
export function isSameName(a: string, b: string): boolean {
  const [short, long] = [words(a), words(b)].sort((x, y) => x.length - y.length) as [string[], string[]];
  return short.length > 0 && short.every((w, i) => w === long[i]) && (short.length === long.length || short.length > 1);
}

/** A name given up longer ago than this is not the one a look was saved under. */
const NAME_DAYS = 800;

export interface RenamedLook {
  readonly security: string;
  readonly lookedAtAs: string;
}

/** Of companies never looked at under their ticker of today, those looked at under another. */
export async function looksUnderOldTickers(companies: SecCompanies, neverLookedAt: readonly string[], looks: ReadonlyMap<string, FirstLook>, today: PlainDate, options: SecReadingOptions): Promise<RenamedLook[]> {
  const US = /^(NASDAQ|NYSE|OTC):/;
  const listed = new Set(companies.map((c) => c.ticker?.replace(/-/g, ".")));
  const orphans = [...looks.values()].filter((l) => US.test(listingKey(l)) && !listed.has(l.ticker));
  const asked = neverLookedAt.filter((s) => US.test(s));
  if (orphans.length === 0 || asked.length === 0) return [];
  const found = await readEachUsCompany(companies, asked, options, async (security, cik, { sec, paced }) => {
    const names = await paced(() => fetchSecNames(sec, cik, addDays(today, -NAME_DAYS)));
    const look = orphans.find((l) => names.some((n) => isSameName(n, l.companyName)));
    return look ? { security, lookedAtAs: listingKey(look) } : null;
  });
  return found.filter((f): f is RenamedLook => f !== null && "lookedAtAs" in f);
}
