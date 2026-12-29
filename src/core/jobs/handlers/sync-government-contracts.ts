import type { ProviderEvent, SharedEventsRepository } from "@/core/db/repositories/events";
import type { FinancialStatementsRepository } from "@/core/db/repositories/financial-statements";
import type { IdeasRepository } from "@/core/db/repositories/ideas";
import type { SecurityMasterRepository } from "@/core/db/repositories/securities";
import type { UniverseRepository } from "@/core/db/repositories/universe";
import { addDays, compareDates, dateInTimeZone, plainDate, toDecimal, type Decimal, type PlainDate } from "@/core/finance";
import { ProviderError } from "@/core/marketdata";
import { companyMatcher } from "@/core/research/company-match";
import { largeContractSignal, SIGNAL_THRESHOLDS, type Signal } from "@/core/research/signals";
import { ensureUniverseSecurity, universeListing } from "@/core/research/universe-listing";
import {
  AUSTENDER_ATTRIBUTION,
  AUSTENDER_PROVIDER_ID,
  austenderUrl,
  USASPENDING_ATTRIBUTION,
  USASPENDING_PROVIDER_ID,
  type ContractsPage,
  type GovernmentContract,
  type usaspendingQuery,
} from "@/core/sources/public-records/government-contracts";
import { PermanentJobError, type JobHandler } from "../runner";

export const SYNC_GOVERNMENT_CONTRACTS_JOB = "sync-government-contracts";
/** Days read each run, so a missed day or a late entry is picked up. */
export const AUSTENDER_DAYS = 3;
/** After an outage the days nothing could be read are read again, up to this many. */
export const AUSTENDER_CATCH_UP_DAYS = 14;
export const USASPENDING_DAYS = 10;
/** Pages of 100 read per run. AusTender gives every contract whatever its size, more than 500 in three days, so it needs more. */
export const AUSTENDER_PAGES = 30;
export const USASPENDING_PAGES = 5;
/** Smallest contracts looked at: a tenth of sales for a company with 50 million of them. */
export const MINIMUM_CONTRACT = "5000000";
/** From this size a contract is noted even when it is small next to sales, or sales are unknown. */
export const NOTED_CONTRACT = "20000000";
/** Yearly sales older than this say little about today. */
const MAX_REVENUE_AGE_DAYS = 730;

interface Revenue {
  readonly period: string;
  readonly value: Decimal;
}

interface Found {
  readonly contract: GovernmentContract;
  readonly securityId: string;
  readonly revenue: Revenue | null;
}

const whole = (d: Decimal) => d.toFixed(0).replace(/\B(?=(\d{3})+(?!\d))/g, ",");
const short = (text: string) => (text.length > 120 ? `${text.slice(0, 119).trimEnd()}…` : text);

/** The signal a contract makes when it is worth a tenth or more of yearly sales. */
export function contractSignal(c: GovernmentContract, revenue: Revenue | null): Signal | null {
  if (!revenue) return null;
  const register = c.provider === AUSTENDER_PROVIDER_ID ? "AusTender" : "USAspending";
  return largeContractSignal({
    announcedOn: dateInTimeZone(c.publishedAt, c.currency === "AUD" ? "Australia/Sydney" : "America/New_York"),
    description: `Government contract from ${c.agency ?? "an unnamed agency"} (${short(c.description)})`,
    value: c.value,
    currency: c.currency,
    lastYearRevenue: revenue.value,
    revenueCurrency: c.currency,
    revenuePeriod: revenue.period,
    register,
  });
}

/** The contract as a shared event; null when it is too small to note. */
export function contractEvent({ contract: c, securityId, revenue }: Found): ProviderEvent | null {
  const value = toDecimal(c.value);
  const share = revenue ? value.div(revenue.value) : null;
  const large = share !== null && share.gte(SIGNAL_THRESHOLDS.contractShareOfRevenue);
  if (!large && value.lt(NOTED_CONTRACT)) return null;
  const size = share ? `${share.times(100).toFixed(1)}% of ${revenue!.period} sales` : "size against sales not known";
  return {
    externalId: c.id,
    kind: "public_record",
    category: "other",
    occurredOn: dateInTimeZone(c.publishedAt, c.currency === "AUD" ? "Australia/Sydney" : "America/New_York"),
    publishedAt: c.publishedAt,
    title: `Government contract: ${c.currency === "AUD" ? "A$" : "US$"}${whole(value)} from ${c.agency ?? "an unnamed agency"} (${size})`,
    materiality: large ? "material" : "info",
    url: c.url,
    details: {
      supplier: c.supplier,
      description: c.description.slice(0, 1000),
      value: c.value,
      currency: c.currency,
      signedOn: c.signedOn,
      shareOfSales: share?.toFixed(4) ?? null,
      salesPeriod: revenue?.period ?? null,
      credit: c.provider === AUSTENDER_PROVIDER_ID ? AUSTENDER_ATTRIBUTION : USASPENDING_ATTRIBUTION,
    },
    securityIds: [securityId],
  };
}

type SourceResult = { status: "read"; contracts: number; matched: number; noted: number; signals: number; complete: boolean } | { status: "failed"; reason: string; detail?: string };

/**
 * Daily job: new Australian and US federal government contracts of listed
 * companies. Suppliers are matched to listings by whole name only
 * (company-match). Australian ones against every ASX listing; US ones against
 * every NASDAQ and NYSE company in the discovery universe, added to the
 * security master only when the contract is large next to its sales. A contract
 * worth a tenth or more of yearly sales becomes a "large contract" signal. A
 * public contract notice is not always the first news: companies often announce
 * a win before the register shows it.
 */
export function syncGovernmentContractsHandler(deps: {
  austender: (url: string) => Promise<ContractsPage>;
  usaspending: (q: Parameters<typeof usaspendingQuery>[0]) => Promise<ContractsPage>;
  securities: Pick<SecurityMasterRepository, "listActive" | "findActive" | "ensure">;
  universe: Pick<UniverseRepository, "companies" | "latestRevenue">;
  statements: Pick<FinancialStatementsRepository, "listForSecurity">;
  events: Pick<SharedEventsRepository, "record">;
  /** When AusTender first failed since it last answered; null when it answered last time. */
  austenderDownSince?: () => Promise<Date | null>;
  users: () => Promise<string[]>;
  ideasFor: (userId: string) => Pick<IdeasRepository, "recordSignal">;
  now?: () => Date;
}): JobHandler {
  const bigEnough = (c: GovernmentContract) => toDecimal(c.value).gte(MINIMUM_CONTRACT);
  return async (ctx) => {
    const payload = ctx.job.payload as { day?: unknown } | null;
    if (typeof payload?.day !== "string") throw new PermanentJobError(`${SYNC_GOVERNMENT_CONTRACTS_JOB} payload needs a day (YYYY-MM-DD)`);
    const day = plainDate(payload.day);
    const now = deps.now?.() ?? new Date();
    const fresh = (periodEnd: PlainDate) => compareDates(periodEnd, addDays(day, -MAX_REVENUE_AGE_DAYS)) >= 0;
    const users = await deps.users();
    if (users.length === 0) return { skipped: "no users" };

    const store = async (provider: string, found: readonly Found[]) => {
      const noted = await deps.events.record(provider, found.flatMap((f) => contractEvent(f) ?? []));
      let signals = 0;
      for (const f of found) {
        const signal = contractSignal(f.contract, f.revenue);
        if (!signal) continue;
        for (const userId of users) if ((await deps.ideasFor(userId).recordSignal(f.securityId, signal, `${provider}:${f.contract.id}`, day)).recorded) signals += 1;
      }
      return { noted, signals };
    };
    const attempt = (key: string, read: () => Promise<SourceResult>) =>
      ctx.step(key, async (): Promise<SourceResult> => {
        try {
          return await read();
        } catch (error) {
          if (!(error instanceof ProviderError)) throw error;
          return { status: "failed", reason: error.kind, detail: error.message };
        }
      });

    const australia = await attempt(AUSTENDER_PROVIDER_ID, async () => {
      const contracts: GovernmentContract[] = [];
      const down = (await deps.austenderDownSince?.()) ?? null;
      const daysBack = (days: number, from = now) => from.getTime() - days * 86_400_000;
      const since = Math.max(Math.min(daysBack(AUSTENDER_DAYS), down ? daysBack(AUSTENDER_DAYS, down) : Infinity), daysBack(AUSTENDER_CATCH_UP_DAYS));
      let url: string | null = austenderUrl(new Date(since), now);
      for (let page = 0; url && page < AUSTENDER_PAGES; page++) {
        const r: ContractsPage = await deps.austender(url);
        contracts.push(...r.contracts);
        url = r.next;
      }
      const matcher = companyMatcher((await deps.securities.listActive()).filter((s) => s.exchangeCode === "ASX"));
      const found: Found[] = [];
      for (const contract of contracts.filter(bigEnough)) {
        const listing = matcher.match(contract.supplier);
        if (!listing) continue;
        const latest = (await deps.statements.listForSecurity(listing.id, { periodLength: "annual" })).filter((s) => s.type === "income" && s.currency === "AUD" && fresh(s.periodEnd)).at(-1);
        const line = latest?.lineItems.find((l) => l.code === "revenue");
        found.push({ contract, securityId: listing.id, revenue: latest && line?.value.gt(0) ? { period: latest.fiscalPeriod, value: line.value.times(latest.unit) } : null });
      }
      return { status: "read", contracts: contracts.length, matched: found.length, complete: url === null, ...(await store(AUSTENDER_PROVIDER_ID, found)) };
    });

    const us = await attempt(USASPENDING_PROVIDER_ID, async () => {
      const companies = new Map((await deps.universe.companies()).flatMap((c) => (universeListing(c) ? [[c.cik, c] as const] : [])));
      if (companies.size === 0) return { status: "failed", reason: "no_companies" };
      const contracts: GovernmentContract[] = [];
      let more = true;
      for (let page = 1; more && page <= USASPENDING_PAGES; page++) {
        const r = await deps.usaspending({ from: addDays(day, -USASPENDING_DAYS), to: day, minimum: Number(MINIMUM_CONTRACT), page });
        contracts.push(...r.contracts);
        more = r.hasMore;
      }
      const matcher = companyMatcher(
        [...companies.values()].flatMap((c) => {
          const listing = universeListing(c);
          return listing ? [{ id: c.cik, ...listing, name: c.name }] : [];
        }),
      );
      const matches = contracts.filter(bigEnough).flatMap((contract) => {
        const listing = matcher.match(contract.supplier);
        return listing ? [{ contract, listing }] : [];
      });
      const revenues = await deps.universe.latestRevenue([...new Set(matches.map((m) => m.listing.id))]);
      const found: Found[] = [];
      for (const { contract, listing } of matches) {
        const r = revenues.get(listing.id);
        const revenue = r && r.value.gt(0) && fresh(r.periodEnd) ? { period: r.period, value: r.value } : null;
        const known = (await deps.securities.findActive(listing.exchangeCode, [listing.ticker])).get(listing.ticker);
        // A company nobody follows is added only for a contract worth a signal.
        const security = known ?? (contractSignal(contract, revenue) ? await ensureUniverseSecurity(deps.securities, companies.get(listing.id)!, users[0]!, "Large US government contract (USAspending)") : null);
        if (security) found.push({ contract, securityId: security.id, revenue });
      }
      return { status: "read", contracts: contracts.length, matched: matches.length, complete: !more, ...(await store(USASPENDING_PROVIDER_ID, found)) };
    });
    return { day, australia, us };
  };
}
