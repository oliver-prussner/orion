/**
 * How often short positions on the ASX jump or collapse, from ASIC's daily
 * reports of the last 100 days. Used to set the rules for short-position
 * signals. Prints counts only.
 */
const NAME = "Orion provider evaluation";

async function report(day: string): Promise<Map<string, { percent: number; ordinary: boolean }> | null> {
  const r = await fetch(`https://download.asic.gov.au/short-selling/RR${day.replaceAll("-", "")}-001-SSDailyAggShortPos.csv`, { headers: { "User-Agent": NAME }, signal: AbortSignal.timeout(30_000) });
  if (!r.ok) return null;
  const out = new Map<string, { percent: number; ordinary: boolean }>();
  for (const line of (await r.text()).split(/\r?\n/).slice(1)) {
    const m = /,([A-Z0-9]{2,6}),\d+,\d+,(\d*\.?\d+)\s*$/.exec(line);
    if (m) out.set(m[1]!, { percent: Number(m[2]), ordinary: m[1]!.length === 3 && /ORD|FPO|CDI|STAPLED/i.test(line) });
  }
  return out;
}

export async function measureShortsScan(today: Date) {
  const days: { day: string; rows: NonNullable<Awaited<ReturnType<typeof report>>> }[] = [];
  let missing = 0;
  for (let back = 100; back >= 1; back--) {
    const d = new Date(today.getTime() - back * 86_400_000);
    if (d.getUTCDay() === 0 || d.getUTCDay() === 6) continue;
    const day = d.toISOString().slice(0, 10);
    const rows = await report(day).catch(() => null);
    if (rows) days.push({ day, rows });
    else missing++;
    await new Promise((r) => setTimeout(r, 200));
  }
  const last = days.at(-1)!;
  const levels = { rows: last.rows.size, ordinary: 0, over1: 0, over5: 0, over10: 0 };
  for (const { percent, ordinary } of last.rows.values()) {
    if (!ordinary) continue;
    levels.ordinary++;
    if (percent >= 1) levels.over1++;
    if (percent >= 5) levels.over5++;
    if (percent >= 10) levels.over10++;
  }
  const ago = (i: number, n: number) => days[Math.max(0, i - n)]!.rows;
  // Counted once per company and kind over the window's last 20 report days, as a signal would be.
  const fired: Record<string, Set<string>> = { "rise to 5%+ by half in 20 days": new Set(), "rise of 2 points in 20 days": new Set(), "rise of 1 point in 5 days": new Set(), "rise of 2 points in 5 days": new Set(), "fall by a third from 5%+ in 60 days": new Set(), "fall by half from 5%+ in 60 days": new Set() };
  for (let i = Math.max(60, days.length - 20); i < days.length; i++) {
    for (const [code, now] of days[i]!.rows) {
      if (!now.ordinary) continue;
      const p = (n: number) => ago(i, n).get(code)?.percent;
      const [p5, p20] = [p(5), p(20)];
      let peak = 0;
      for (let k = Math.max(0, i - 60); k < i; k++) peak = Math.max(peak, days[k]!.rows.get(code)?.percent ?? 0);
      if (p20 !== undefined && now.percent >= 5 && now.percent >= p20 * 1.5) fired["rise to 5%+ by half in 20 days"]!.add(code);
      if (p20 !== undefined && now.percent - p20 >= 2) fired["rise of 2 points in 20 days"]!.add(code);
      if (p5 !== undefined && now.percent - p5 >= 1) fired["rise of 1 point in 5 days"]!.add(code);
      if (p5 !== undefined && now.percent - p5 >= 2) fired["rise of 2 points in 5 days"]!.add(code);
      if (peak > 5 && now.percent <= peak * (2 / 3)) fired["fall by a third from 5%+ in 60 days"]!.add(code);
      if (peak > 5 && now.percent <= peak * 0.5) fired["fall by half from 5%+ in 60 days"]!.add(code);
    }
  }
  return { days: days.length, missing, first: days[0]!.day, last: last.day, levels, companiesOver20Days: Object.fromEntries(Object.entries(fired).map(([k, v]) => [k, v.size])) };
}
