/**
 * Shape of the 13D filings (a holder of 5% or more who may want a say) in the
 * last SEC daily indexes: which XML tags the submissions carry, how many can be
 * read, and how many are first filings. Prints tag names and counts only.
 */
const ROW = /^(SC(?:HEDULE)? 13D(?:\/A)?)\s{2,}(\S.*?)\s{2,}(\d{1,10})\s+(\d{8}|\d{4}-\d{2}-\d{2})\s+(edgar\/data\/\d+\/(\d{10}-\d{2}-\d{6})\.txt)\s*$/;

export async function measureSchedule13d(userAgent: string, today: Date, days = 5) {
  const get = async (url: string) => {
    await new Promise((r) => setTimeout(r, 150));
    return fetch(url, { headers: { "User-Agent": userAgent }, signal: AbortSignal.timeout(30_000) });
  };
  const tags = new Map<string, number>();
  const count: Record<string, number> = { days: 0, submissions: 0, withXml: 0, subjectIsIssuer: 0, first: 0, amended: 0, persons: 0, percentAsNumber: 0 };
  const percents: string[] = [];
  const purposes: Record<string, number> = {};
  for (let back = 1; back <= 12 && count.days! < days; back++) {
    const d = new Date(today.getTime() - back * 86_400_000).toISOString().slice(0, 10);
    const index = await get(`https://www.sec.gov/Archives/edgar/daily-index/${d.slice(0, 4)}/QTR${Math.ceil(Number(d.slice(5, 7)) / 3)}/form.${d.replaceAll("-", "")}.idx`);
    if (!index.ok) continue;
    count.days!++;
    const seen = new Map<string, { form: string; path: string }>();
    for (const line of (await index.text()).split(/\r?\n/)) {
      const m = ROW.exec(line);
      if (m) seen.set(m[6]!, { form: m[1]!, path: m[5]! });
    }
    for (const f of seen.values()) {
      count.submissions!++;
      if (f.form.endsWith("/A")) { count.amended!++; continue; }
      count.first!++;
      const r = await get(`https://www.sec.gov/Archives/${f.path}`);
      if (!r.ok) continue;
      const text = await r.text();
      const xml = /<XML>([\s\S]*?)<\/XML>/.exec(text)?.[1];
      if (!xml) continue;
      count.withXml!++;
      for (const t of new Set([...xml.matchAll(/<([A-Za-z0-9:]+)[\s>]/g)].map((m) => m[1]!))) tags.set(t, (tags.get(t) ?? 0) + 1);
      const subject = /SUBJECT COMPANY:[\s\S]*?CENTRAL INDEX KEY:\s*(\d+)/.exec(text)?.[1];
      const issuer = /<(?:\w+:)?issuerC[iI][kK]>\s*(\d+)/.exec(xml)?.[1];
      if (subject && issuer && Number(subject) === Number(issuer)) count.subjectIsIssuer!++;
      for (const m of xml.matchAll(/<(?:\w+:)?percentOfClass>([^<]*)</g)) {
        count.persons!++;
        if (/^\s*\d+(\.\d+)?\s*$/.test(m[1]!)) count.percentAsNumber!++;
        if (percents.length < 20) percents.push(m[1]!.slice(0, 12));
      }
      const purpose = (/<(?:\w+:)?transactionPurpose>([\s\S]*?)<\//.exec(xml)?.[1] ?? "").toLowerCase();
      for (const word of ["undervalued", "strategic alternatives", "board", "merger agreement", "initial public offering", "business combination"]) if (purpose.includes(word)) purposes[word] = (purposes[word] ?? 0) + 1;
    }
  }
  console.log(JSON.stringify({ count, percents, purposes }));
  console.log([...tags].map(([t, n]) => `${t}:${n}`).join(" "));
  return count;
}
