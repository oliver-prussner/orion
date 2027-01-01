import type { IdeasRepository } from "@/core/db/repositories/ideas";
import type { SharedEventsRepository } from "@/core/db/repositories/events";
import type { SecurityMasterRepository } from "@/core/db/repositories/securities";
import type { UniverseRepository } from "@/core/db/repositories/universe";
import { addDays, plainDate, type PlainDate } from "@/core/finance";
import { ProviderError, SEC_PROVIDER_ID, type Form4Summary, type SecFiling, type SecIndexEntry } from "@/core/marketdata";
import { buyingTotals, byStrength, INSIDER_SCAN, insiderCluster, isInsiderPurchase, lateReportNotice, withLateReport, type InsiderBuyingRow, type InsiderCluster, type InsiderPurchaseFiling } from "@/core/research/insider-scan";
import { insiderBuyingSignal } from "@/core/research/signals";
import { ensureUniverseSecurity, universeListing } from "@/core/research/universe-listing";
import { PermanentJobError, type JobHandler } from "../runner";
import { filingsToEvents } from "./sync-sec-filings";

export const SCAN_INSIDER_BUYING_JOB = "scan-insider-buying";
/** Form 4s read for the day at most, companies with the most filings first (391 to 629 a day, 21 to 23 December 2026). */
export const SCAN_FORM4_LIMIT = 1200;
/** Companies with a purchase that day whose last 30 days are read, at most. */
export const SCAN_COMPANY_LIMIT = 40;
/** Form 4s read per company when looking back. */
const LOOKBACK_FILINGS = 40;
/** Requests go out in groups of four, at most one group each half second: 8 a second, under SEC's limit of 10. */
const GROUP = 4;
const GROUP_MS = 500;
/** Wait before filings that did not answer are asked for once more. */
const SECOND_TRY_MS = 5_000;
/** Form 4s per saved step, so a run cut short carries on where it stopped. */
const CHUNK = 200;

/** On a day SEC was closed (or late), the newest index of this many days before it is read instead. */
const INDEX_LOOKBACK_DAYS = 5;

/** Why a filing could not be read, without its address: "unavailable: HTTP 503". */
function reasonOf(error: ProviderError): string {
  return error.message.replace(/^\[[^\]]*\] /, "").replace(/(?: for|:) GET .*$/, "");
}

/** Every weekday has an index except US holidays. */
function isWeekday(day: PlainDate): boolean {
  const d = new Date(`${day}T00:00:00Z`).getUTCDay();
  return d >= 1 && d <= 5;
}

/**
 * Daily job (D-057): reads every Form 4 SEC received the day before from
 * companies on NASDAQ and NYSE, and looks for several directors or officers of
 * one company buying on market within 30 days. The strongest one becomes an idea,
 * so ollie hears about companies nobody follows yet. One that filed a report late
 * in the past year goes after the others and carries a caution (D-060). Runs in the Sydney
 * afternoon: SEC publishes a day's index late in the evening, New York time.
 * After a holiday it reads the last day that has an index: what was already
 * signalled is skipped, so the next strongest company gets its turn. A day
 * whose index came too late for its own run is read with the next one.
 */
export function scanInsiderBuyingHandler(deps: {
  fetchIndex: (day: PlainDate) => Promise<SecIndexEntry[] | null>;
  fetchSubmission: (entry: SecIndexEntry) => Promise<Form4Summary>;
  fetchFilings: (cik: string, since: PlainDate) => Promise<readonly SecFiling[]>;
  fetchForm4: (accessionNumber: string, url: string) => Promise<Form4Summary>;
  universe: Pick<UniverseRepository, "companies">;
  securities: Pick<SecurityMasterRepository, "ensure">;
  events: Pick<SharedEventsRepository, "record">;
  users: () => Promise<string[]>;
  /** The days earlier runs have read. */
  daysRead: () => Promise<ReadonlySet<string>>;
  ideasFor: (userId: string) => Pick<IdeasRepository, "recordSignal">;
  /** Waits; replaced in tests. */
  pause?: (ms: number) => Promise<void>;
}): JobHandler {
  const pause = deps.pause ?? ((ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)));

  /** Runs `read` over the items at a pace SEC allows; items that fail are kept with their error, a rate limit stops the job. */
  async function onePass<T, R>(items: readonly T[], read: (item: T) => Promise<R>): Promise<{ read: { item: T; value: R }[]; failed: { item: T; error: ProviderError }[] }> {
    const out: { item: T; value: R }[] = [];
    const failed: { item: T; error: ProviderError }[] = [];
    for (let i = 0; i < items.length; i += GROUP) {
      const [results] = await Promise.all([Promise.allSettled(items.slice(i, i + GROUP).map(read)), pause(GROUP_MS)]);
      results.forEach((r, n) => {
        if (r.status === "fulfilled") return void out.push({ item: items[i + n]!, value: r.value });
        if (!(r.reason instanceof ProviderError) || r.reason.kind === "rate_limited") throw r.reason;
        failed.push({ item: items[i + n]!, error: r.reason });
      });
    }
    return { read: out, failed };
  }

  /**
   * One pass, then once more for the filings that gave no answer: 3 to 12 in a
   * hundred did not on the last days of December 2026, and the same filings
   * all opened later. Not when most failed, because then SEC is down.
   */
  async function paced<T, R>(items: readonly T[], read: (item: T) => Promise<R>): Promise<{ read: { item: T; value: R }[]; failed: number; secondTry: number; why: string[] }> {
    const one = await onePass(items, read);
    const again = one.failed.filter((f) => f.error.kind === "unavailable").map((f) => f.item);
    if (again.length === 0 || (items.length > GROUP && again.length * 2 > items.length)) return { read: one.read, failed: one.failed.length, secondTry: 0, why: one.failed.map((f) => reasonOf(f.error)) };
    await pause(SECOND_TRY_MS);
    const two = await onePass(again, read);
    const left = [...one.failed.filter((f) => f.error.kind !== "unavailable"), ...two.failed];
    return { read: [...one.read, ...two.read], failed: left.length, secondTry: two.read.length, why: left.map((f) => reasonOf(f.error)) };
  }

  return async (ctx) => {
    const payload = ctx.job.payload as { day?: unknown } | null;
    if (typeof payload?.day !== "string") throw new PermanentJobError(`${SCAN_INSIDER_BUYING_JOB} payload needs a day (YYYY-MM-DD)`);
    const day = plainDate(payload.day);
    const yesterday = addDays(day, -1);
    if (!isWeekday(yesterday)) return { filed: yesterday, skipped: "weekend in the US" };
    const users = await deps.users();
    if (users.length === 0) return { skipped: "no users" };

    const companies = new Map((await deps.universe.companies()).filter((c) => universeListing(c) !== null).map((c) => [String(Number(c.cik)), c]));
    // Zero filings found would look like a quiet day (it did for the first five days, D-123).
    if (companies.size === 0) return { status: "failed", reason: "no_companies" };
    let filed = yesterday;
    let index = await deps.fetchIndex(filed);
    for (let back = 1; index === null && back <= INDEX_LOOKBACK_DAYS; back++) {
      filed = addDays(yesterday, -back);
      if (isWeekday(filed)) index = await deps.fetchIndex(filed);
    }
    if (index === null) return { filed: yesterday, skipped: "SEC has no index for this day or the days before it" };
    const done = await deps.daysRead();
    const alsoRead: PlainDate[] = [];
    for (let back = 1; back <= INDEX_LOOKBACK_DAYS; back++) {
      const missed = addDays(yesterday, -back);
      if (missed >= filed || !isWeekday(missed) || done.has(missed)) continue;
      const late = await deps.fetchIndex(missed);
      if (late === null) continue;
      index = [...index, ...late];
      alsoRead.push(missed);
    }
    const perCompany = new Map<string, number>();
    const form4s = index.filter((e) => e.form === "4" && companies.has(e.cik));
    for (const e of form4s) perCompany.set(e.cik, (perCompany.get(e.cik) ?? 0) + 1);
    const ordered = form4s.toSorted((a, b) => perCompany.get(b.cik)! - perCompany.get(a.cik)! || a.cik.localeCompare(b.cik) || a.accessionNumber.localeCompare(b.accessionNumber));
    const toRead = ordered.slice(0, SCAN_FORM4_LIMIT);

    // Step 1: which companies had a director or officer buying that day.
    const buying: string[] = [];
    let failed = 0;
    let secondTry = 0;
    const failedWhy: Record<string, number> = {};
    const count = (r: { failed: number; secondTry: number; why: readonly string[] }) => {
      failed += r.failed;
      secondTry += r.secondTry;
      for (const w of r.why) failedWhy[w] = (failedWhy[w] ?? 0) + 1;
    };
    for (let i = 0; i < toRead.length; i += CHUNK) {
      const r = await ctx.step(`form4:${filed}:${i}`, async () => {
        const chunk = await paced(toRead.slice(i, i + CHUNK), deps.fetchSubmission);
        return { ciks: chunk.read.filter((x) => isInsiderPurchase(x.value)).map((x) => x.item.cik), failed: chunk.failed, secondTry: chunk.secondTry, why: chunk.why };
      });
      buying.push(...r.ciks);
      count(r);
    }
    const buysPerCompany = new Map<string, number>();
    for (const cik of buying) buysPerCompany.set(cik, (buysPerCompany.get(cik) ?? 0) + 1);
    const candidates = [...buysPerCompany.keys()].toSorted((a, b) => buysPerCompany.get(b)! - buysPerCompany.get(a)! || a.localeCompare(b));

    // Step 2: those companies' purchases over the last 30 days.
    const clusters: { cik: string; cluster: InsiderCluster; filings: SecFiling[]; summaries: Map<string, Form4Summary>; purchases: InsiderPurchaseFiling[]; late: SecFiling | null }[] = [];
    const buyingNow: InsiderBuyingRow[] = [];
    const since = addDays(filed, -INSIDER_SCAN.days);
    for (const cik of candidates.slice(0, SCAN_COMPANY_LIMIT)) {
      try {
        const recent = await deps.fetchFilings(cik, addDays(filed, -INSIDER_SCAN.lateReportDays));
        const filings = recent.filter((f) => f.form === "4" && f.filingDate >= since && f.filingDate <= filed).slice(0, LOOKBACK_FILINGS);
        const r = await paced(filings, (f) => deps.fetchForm4(f.accessionNumber, f.url));
        count(r);
        const purchases = r.read.map(({ item, value }) => ({ accessionNumber: item.accessionNumber, filedOn: item.filingDate, form4: value }));
        const cluster = insiderCluster(purchases, filed);
        const totals = buyingTotals(purchases, filed);
        if (totals.total.gte(INSIDER_SCAN.listedFromUsd)) buyingNow.push({ cik, buyers: totals.buyers, totalUsd: totals.total.toFixed(0), onePrice: totals.onePrice, lateReport: lateReportNotice(recent, filed) !== null });
        if (cluster) clusters.push({ cik, cluster, filings: r.read.map((x) => x.item), summaries: new Map(r.read.map((x) => [x.item.accessionNumber, x.value])), purchases, late: lateReportNotice(recent, filed) });
      } catch (error) {
        if (!(error instanceof ProviderError) || error.kind === "rate_limited") throw error;
        count({ failed: 1, secondTry: 0, why: [reasonOf(error)] });
      }
    }

    // Step 3: the strongest, those without a late report first, become signals, up to the daily limit. A company already signalled this month adds nothing and doesn't use up a place.
    let signals = 0;
    let opened = 0;
    for (const c of clusters.toSorted((a, b) => Number(a.late !== null) - Number(b.late !== null) || byStrength(a.cluster, b.cluster))) {
      if (signals >= INSIDER_SCAN.newCompaniesPerDay) break;
      const bought = c.purchases.filter((p) => isInsiderPurchase(p.form4));
      const buying = insiderBuyingSignal(
        bought.map((p) => ({ owner: p.form4.owner, role: p.form4.officerTitle ?? (p.form4.roles.includes("officer") ? "officer" : "director"), filedOn: p.filedOn, valueUsd: p.form4.bought.value })),
        filed,
      );
      if (!buying) continue;
      const signal = c.late ? withLateReport(buying, c.late) : buying;
      const security = await ensureUniverseSecurity(deps.securities, companies.get(c.cik)!, users[0]!, "Several insiders buying (SEC Form 4, market-wide scan)");
      if (!security) continue;
      const purchased = new Set(bought.map((p) => p.accessionNumber));
      await deps.events.record(SEC_PROVIDER_ID, filingsToEvents(security.id, [...(c.late ? [c.late] : []), ...c.filings.filter((f) => purchased.has(f.accessionNumber))], c.summaries));
      let isNew = false;
      for (const userId of users) {
        // The same reference as scan-signals uses, so a followed company isn't signalled twice.
        const r = await deps.ideasFor(userId).recordSignal(security.id, signal, `insider-buying:${signal.firstAvailableOn.slice(0, 7)}`, day);
        if (r.recorded) isNew = true;
        if (r.openedIdea) opened += 1;
      }
      if (isNew) signals += 1;
    }
    return { status: "read", filed, ...(filed === yesterday ? {} : { noIndexFor: yesterday }), ...(alsoRead.length > 0 ? { alsoRead } : {}), form4s: form4s.length, read: toRead.length, failed, ...(secondTry > 0 ? { secondTry } : {}), ...(failed > 0 ? { failedWhy } : {}), companiesBuying: candidates.length, companiesChecked: Math.min(candidates.length, SCAN_COMPANY_LIMIT), clusters: clusters.length, lateFilers: clusters.filter((c) => c.late !== null).length, signals, opened, buying: buyingNow };
  };
}

/** The days a run's stored result says it read; one that found no filings (D-123) read none. */
export function daysReadIn(results: readonly unknown[]): Set<string> {
  return new Set(
    results.flatMap((r) => {
      const { filed, alsoRead, read } = (r ?? {}) as { filed?: unknown; alsoRead?: unknown; read?: unknown };
      return typeof read === "number" && read > 0 ? [filed, ...(Array.isArray(alsoRead) ? alsoRead : [])].filter((d) => typeof d === "string") : [];
    }),
  );
}
