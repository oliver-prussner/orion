/**
 * How often several insiders of one listed US company buy on market, from the
 * last few SEC daily indexes. Used to set the market-wide scan's thresholds.
 * Returns counts only: no company, person or amount.
 */
const GAP_MS = 140; // about 7 requests a second, under SEC's limit of 10

const ROW = /^(\S.*?)\s{2,}(\S.*?)\s{2,}(\d{1,10})\s+(\d{8}|\d{4}-\d{2}-\d{2})\s+(edgar\/data\/\d+\/(\d{10}-\d{2}-\d{6})\.txt)\s*$/;
const blocks = (xml: string, tag: string) => [...xml.matchAll(new RegExp(`<${tag}(?:\\s[^>]*)?>([\\s\\S]*?)</${tag}>`, "g"))].map((m) => m[1]!);
const num = (xml: string, tag: string) => Number((blocks(xml, tag)[0] ?? "").replace(/<[^>]*>/g, "").replaceAll(",", "").trim()) || 0;
const yes = (xml: string, tag: string) => /^\s*(1|true)\s*$/i.test(blocks(xml, tag)[0] ?? "");

interface Buy {
  owner: string;
  value: number;
  price: number;
}

function purchase(text: string): Buy | null {
  const owners = blocks(text, "reportingOwner");
  if (!owners.some((o) => yes(o, "isDirector") || yes(o, "isOfficer"))) return null;
  let [value, shares] = [0, 0];
  for (const t of blocks(text, "nonDerivativeTransaction")) {
    if ((blocks(t, "transactionCode")[0] ?? "").trim() !== "P") continue;
    shares += num(t, "transactionShares");
    value += num(t, "transactionShares") * num(t, "transactionPricePerShare");
  }
  return value > 0 ? { owner: (blocks(owners[0]!, "rptOwnerCik")[0] ?? "").trim(), value, price: value / shares } : null;
}

export async function measureInsiderScan(userAgent: string, today: Date, days = 3) {
  let next = Date.now();
  const get = async (url: string) => {
    const wait = next - Date.now();
    next = Math.max(next, Date.now()) + GAP_MS;
    if (wait > 0) await new Promise((r) => setTimeout(r, wait));
    return fetch(url, { headers: { "User-Agent": userAgent }, signal: AbortSignal.timeout(30_000) });
  };
  const pool = async <T>(items: readonly T[], fn: (item: T) => Promise<void>) => {
    const queue = [...items];
    await Promise.all(Array.from({ length: 6 }, async () => { for (let i = queue.shift(); i !== undefined; i = queue.shift()) await fn(i); }));
  };
  const list = (await (await get("https://www.sec.gov/files/company_tickers_exchange.json")).json()) as { data: [number, string, string, string | null][] };
  const listed = new Set(list.data.filter((r) => r[3] === "Nasdaq" || r[3] === "NYSE").map((r) => String(r[0])));
  const out: Record<string, unknown>[] = [];
  for (let back = 1; back <= 9 && out.length < days; back++) {
    const d = new Date(today.getTime() - back * 86_400_000).toISOString().slice(0, 10);
    const index = await get(`https://www.sec.gov/Archives/edgar/daily-index/${d.slice(0, 4)}/QTR${Math.ceil(Number(d.slice(5, 7)) / 3)}/form.${d.replaceAll("-", "")}.idx`);
    if (!index.ok) {
      console.log(JSON.stringify({ day: d, index: index.status }));
      continue;
    }
    const lines = (await index.text()).split(/\r?\n/);
    const table = lines.slice(lines.findIndex((l) => /^-{20,}\s*$/.test(l)) + 1).filter((l) => l.trim());
    const parsed = table.map((l) => ROW.exec(l)).filter((m) => m !== null);
    const form4 = parsed.filter((m) => m[1] === "4" && listed.has(m[3]!));
    const started = Date.now();
    const buyers = new Map<string, Buy[]>();
    let failed = 0;
    await pool(form4, async (m) => {
      const r = await get(`https://www.sec.gov/Archives/${m[5]!}`).catch(() => null);
      if (!r?.ok) return void failed++;
      const buy = purchase(await r.text());
      if (buy) buyers.set(m[3]!, [...(buyers.get(m[3]!) ?? []), buy]);
    });
    // Look back 30 days for each company with a purchase that day.
    const since = new Date(Date.parse(d) - 30 * 86_400_000).toISOString().slice(0, 10);
    const clusters: { buyers: number; total: number; onePrice: boolean }[] = [];
    let lookups = 0;
    for (const [cik] of buyers) {
      const r = await get(`https://data.sec.gov/submissions/CIK${cik.padStart(10, "0")}.json`);
      if (!r.ok) { failed++; continue; }
      const recent = ((await r.json()) as { filings: { recent: Record<"form" | "filingDate" | "accessionNumber", string[]> } }).filings.recent;
      const accessions = recent.form.flatMap((f, i) => (f === "4" && recent.filingDate[i]! >= since && recent.filingDate[i]! <= d ? [recent.accessionNumber[i]!] : [])).slice(0, 40);
      const buys: Buy[] = [];
      await pool(accessions, async (a) => {
        lookups++;
        const f = await get(`https://www.sec.gov/Archives/edgar/data/${cik}/${a}.txt`).catch(() => null);
        if (!f?.ok) return void failed++;
        const b = purchase(await f.text());
        if (b) buys.push(b);
      });
      const prices = buys.map((b) => b.price);
      clusters.push({ buyers: new Set(buys.map((b) => b.owner)).size, total: buys.reduce((s, b) => s + b.value, 0), onePrice: buys.length > 1 && Math.max(...prices) - Math.min(...prices) < 0.005 });
    }
    const count = (n: number, usd: number) => clusters.filter((c) => c.buyers >= n && c.total >= usd && !c.onePrice).length;
    out.push({
      day: d, tableRows: table.length, parsedRows: parsed.length, form4Listed: form4.length, failed, seconds: Math.round((Date.now() - started) / 1000), companiesBuying: buyers.size, lookups,
      onePrice: clusters.filter((c) => c.onePrice && c.buyers >= 2).length,
      clusters: { "2+": count(2, 0), "3+": count(3, 0), "3+ 200k": count(3, 200_000), "3+ 500k": count(3, 500_000), "4+": count(4, 0), "5+": count(5, 0) },
    });
    console.log(JSON.stringify(out.at(-1)));
  }
  return { days: out.length };
}
