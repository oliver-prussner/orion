import { compareWording, filingWords, yearEarlier, type WordingChange } from "../../src/core/research/filing-wording.ts";

/** Listed companies sampled, spread evenly over SEC's list. */
const SAMPLE = 160;
/** Requests start at least this far apart: about 7 a second, under SEC's limit of 10. */
const GAP_MS = 150;
const WORKERS = 6;
const PERCENTILES = [5, 10, 20, 25, 50, 75, 90];

interface Listed {
  form: string;
  reportDate: string | null;
  url: string;
}

/**
 * Measures how alike each sampled company's newest 10-K and 10-Q are to the
 * same report a year earlier. Returns counts and percentiles, no company data.
 */
export async function measureWording(userAgent: string) {
  if (!userAgent) throw new Error("SEC_USER_AGENT is not set");
  let nextAt = 0;
  const get = async (url: string): Promise<string | null> => {
    const at = Math.max(Date.now(), nextAt);
    nextAt = at + GAP_MS;
    await new Promise((r) => setTimeout(r, at - Date.now()));
    try {
      const res = await fetch(url, { headers: { "User-Agent": userAgent }, signal: AbortSignal.timeout(60_000) });
      return res.ok ? await res.text() : null;
    } catch {
      return null;
    }
  };
  const list = await get("https://www.sec.gov/files/company_tickers_exchange.json");
  if (!list) throw new Error("SEC's company list could not be read");
  const rows = (JSON.parse(list) as { data: [number, string, string, string | null][] }).data.filter((r) => r[3] === "NYSE" || r[3] === "Nasdaq");
  const ciks = [...new Set(rows.map((r) => r[0]))];
  const step = Math.max(1, Math.floor(ciks.length / SAMPLE));
  const queue = ciks.filter((_, i) => i % step === 0).slice(0, SAMPLE);
  const found: Record<string, WordingChange[]> = { "10-K": [], "10-Q": [] };
  const missed = { noFilings: 0, noPair: 0, unread: 0, tooShort: 0 };

  const measure = async (cik: number) => {
    const body = await get(`https://data.sec.gov/submissions/CIK${String(cik).padStart(10, "0")}.json`);
    if (!body) return void missed.noFilings++;
    const r = (JSON.parse(body) as { filings: { recent: { form: string[]; reportDate: string[]; accessionNumber: string[]; primaryDocument: string[] } } }).filings.recent;
    const filings: Listed[] = r.form.map((form, i) => ({ form, reportDate: r.reportDate[i] || null, url: `https://www.sec.gov/Archives/edgar/data/${cik}/${r.accessionNumber[i]!.replaceAll("-", "")}/${r.primaryDocument[i]}` }));
    for (const form of ["10-K", "10-Q"]) {
      const latest = filings.find((f) => f.form === form);
      const before = latest ? yearEarlier(latest, filings) : null;
      if (!latest || !before) {
        missed.noPair++;
        continue;
      }
      const [a, b] = await Promise.all([get(latest.url), get(before.url)]);
      if (!a || !b) {
        missed.unread++;
        continue;
      }
      const change = compareWording(filingWords(a), filingWords(b));
      if (change) found[form]!.push(change);
      else missed.tooShort++;
    }
  };
  await Promise.all(
    Array.from({ length: WORKERS }, async () => {
      for (let cik = queue.shift(); cik !== undefined; cik = queue.shift()) await measure(cik);
    }),
  );
  const spread = (values: number[]) => {
    const sorted = values.toSorted((x, y) => x - y);
    return Object.fromEntries(PERCENTILES.map((p) => [`p${p}`, sorted.length ? Number(sorted[Math.min(sorted.length - 1, Math.floor((p / 100) * sorted.length))]!.toFixed(4)) : null]));
  };
  return { listed: ciks.length, missed, forms: Object.fromEntries(Object.entries(found).map(([form, c]) => [form, { compared: c.length, cosine: spread(c.map((x) => x.cosine)), jaccard: spread(c.map((x) => x.jaccard)), words: spread(c.map((x) => x.words)) }])) };
}
