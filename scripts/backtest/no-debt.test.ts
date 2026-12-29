/**
 * Does silence about borrowings mean a company has none (D-145)? Reads the
 * accounts of companies without a debt line, and of companies whose debt is
 * known, with those lines taken out: how often would Orion say "none" for a
 * company that has debt? Skipped in normal test runs; the "Backtest" workflow,
 * part "revenue", runs it by hand. Prints counts only, never a company.
 */
import { describe, expect, it } from "vitest";
import { totalRevenueTag, SEC_REVENUE_TAGS, toDecimal, type Decimal } from "@/core/finance";
import { fetchSecFrame, InMemoryRawResponseStore, parseSecCompanyFacts, secLineTags } from "@/core/marketdata";
import { userAgent } from "./sec-frames";

const SAMPLE = 250;
const AT = "CY2025Q4I";

describe.skipIf(!process.env.RUN_REVENUE_TAGS)("SEC companies without borrowings", () => {
  it("checks silence against companies whose debt is known", { timeout: 800_000 }, async () => {
    const wait = () => new Promise((resolve) => setTimeout(resolve, 150)); // SEC limit: 10 requests a second.
    const frame = async (concept: string, period: string): Promise<Map<string, Decimal>> => {
      await wait();
      return fetchSecFrame({ store: new InMemoryRawResponseStore(), userAgent }, concept, "USD", period).then(({ data }) => new Map(data.rows.map((r) => [r.cik, r.value])), () => new Map());
    };
    const revenue = new Map<string, Map<string, Decimal>>();
    for (const tag of SEC_REVENUE_TAGS) revenue.set(tag, await frame(tag, "CY2025"));
    const [assets, currentLiabilities] = [await frame("Assets", AT), await frame("LiabilitiesCurrent", AT)];
    const debtTags = secLineTags(["current_debt", "long_term_debt"]);
    const debt = await Promise.all(debtTags.map((tag, i) => new Promise((r) => setTimeout(r, i * 200)).then(() => frame(tag, AT))));
    const companies = [...new Set([...revenue.values()].flatMap((m) => [...m.keys()]))].filter((cik) => {
      const at = (tag: string) => revenue.get(tag)?.get(cik);
      return at(totalRevenueTag(at)!)!.greaterThanOrEqualTo(100_000_000) && assets.has(cik) && currentLiabilities.has(cik);
    }).sort();
    const owed = (cik: string) => debt.reduce((most, m) => (m.get(cik)?.greaterThan(most) ? m.get(cik)! : most), toDecimal(0));
    const every = (list: string[]) => list.filter((_, i) => i % Math.max(1, Math.floor(list.length / SAMPLE)) === 0).slice(0, SAMPLE);
    const silent = companies.filter((c) => !debt.some((m) => m.has(c)));
    const owing = companies.filter((c) => owed(c).greaterThan(assets.get(c)!.times("0.01")));
    console.log(`  ${companies.length} companies; ${silent.length} give no debt line, ${owing.length} owe over 1% of their assets.`);

    // The search reads whole lists, not each company's accounts: is a missing interest figure enough to say "none" there?
    const interest = await Promise.all(["InterestExpense", "InterestExpenseNonoperating", "InterestExpenseDebt", "InterestAndDebtExpense", "InterestPaidNet", "InterestPaid"].map((tag, i) => new Promise((r) => setTimeout(r, i * 200)).then(() => frame(tag, "CY2025"))));
    const flows = await Promise.all(["RepaymentsOfDebt", "RepaymentsOfLongTermDebt", "RepaymentsOfLinesOfCredit", "ProceedsFromIssuanceOfLongTermDebt", "ProceedsFromLinesOfCredit"].map((tag, i) => new Promise((r) => setTimeout(r, i * 200)).then(() => frame(tag, "CY2025"))));
    const above = (frames: Map<string, Decimal>[], c: string, share: string) => frames.some((m) => m.get(c)?.abs().greaterThan(assets.get(c)!.times(share)));
    const quiet = (c: string, withFlows: boolean) => !above(interest, c, "0.001") && !(withFlows && above(flows, c, "0.01"));
    const heavy = companies.filter((c) => owed(c).greaterThan(assets.get(c)!.times("0.1")));
    for (const withFlows of [false, true]) console.log(`  by interest${withFlows ? " and repayments" : ""}: none for ${silent.filter((c) => quiet(c, withFlows)).length} of ${silent.length} silent; wrongly none for ${owing.filter((c) => quiet(c, withFlows)).length} of ${owing.length} owing over 1% of assets, ${heavy.filter((c) => quiet(c, withFlows)).length} of ${heavy.length} owing over 10%`);

    const read = async (cik: string, without: readonly string[]) => {
      await wait();
      const response = await fetch(`https://data.sec.gov/api/xbrl/companyfacts/CIK${cik.padStart(10, "0")}.json`, { headers: { "User-Agent": userAgent } });
      if (!response.ok) return null;
      const body = JSON.parse(await response.text()) as { facts: { "us-gaap"?: Record<string, unknown> } };
      for (const tag of without) delete body.facts["us-gaap"]?.[tag];
      const last = parseSecCompanyFacts({ body: JSON.stringify(body) }).filter((s) => s.type === "balance_sheet").at(-1);
      const line = last?.lineItems.find((l) => l.code === "long_term_debt") ?? last?.lineItems.find((l) => l.code === "current_debt");
      return line ? (line.label.startsWith("None reported") ? "none" : "given") : "missing";
    };
    for (const [name, list, without] of [["no debt line", every(silent), []], ["debt known, its lines taken out", every(owing), debtTags]] as const) {
      const counts = new Map<string, number>();
      for (const cik of list) {
        const result = (await read(cik, without).catch(() => null)) ?? "not read";
        const key = `${result}${quiet(cik, true) ? " (lists agree: none)" : ""}`;
        counts.set(key, (counts.get(key) ?? 0) + 1);
      }
      console.log(`  ${name}, ${list.length} companies: ${[...counts].map(([k, n]) => `${k} ${n}`).join(", ")}`);
    }
    expect(companies.length).toBeGreaterThan(0);
  });
});
