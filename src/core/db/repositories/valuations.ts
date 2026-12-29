import { and, asc, desc, eq, inArray, max } from "drizzle-orm";
import type { PgDatabase, PgQueryResultHKT } from "drizzle-orm/pg-core";
import { currency, plainDate, toDecimal, type CurrencyCode, type Decimal, type PlainDate } from "@/core/finance";
import { parseExplorerInputs, runExplorerValuation, type ExplorerInputs, type ExplorerOutputs } from "@/core/valuation/explorer-inputs";
import { forecastRows, parseValuationInputs, readOutputs, runValuation, type RiskTier, type ValuationInputs, type ValuationOutputs } from "@/core/valuation/inputs";
import * as schema from "../schema";
import { auditLog, exchanges, securities, valuationForecasts, valuationVersions } from "../schema";

type Database = PgDatabase<PgQueryResultHKT, typeof schema>;

interface VersionCommon {
  readonly id: string;
  readonly securityId: string;
  readonly ticker: string;
  readonly exchangeCode: string;
  readonly securityName: string;
  readonly versionNumber: number;
  readonly asOf: PlainDate;
  readonly currency: CurrencyCode;
  readonly baseValuePerShare: Decimal;
  readonly lowValuePerShare: Decimal;
  readonly highValuePerShare: Decimal;
  readonly weightedValuePerShare: Decimal | null;
  readonly dataSnapshot: Record<string, unknown>;
  readonly notes: string | null;
  readonly changeSummary: string | null;
  readonly createdAt: Date;
}

/** A discounted cash flow version (issue #45). */
export interface DcfValuationVersion extends VersionCommon {
  readonly method: "dcf";
  readonly inputs: ValuationInputs;
  readonly outputs: ValuationOutputs;
}

/** An explorer version: risked net asset value of projects not yet producing (issue #198). */
export interface ExplorerValuationVersion extends VersionCommon {
  readonly method: "risked_nav";
  readonly inputs: ExplorerInputs;
  readonly outputs: ExplorerOutputs;
}

/** A saved valuation; narrow on `method` before reading method-specific inputs or outputs. */
export type ValuationVersion = DcfValuationVersion | ExplorerValuationVersion;

/** What other modules (Dashboard, Watchlists, Chat) need to compare price with value. */
export interface LatestIntrinsicValue {
  readonly securityId: string;
  readonly versionId: string;
  readonly versionNumber: number;
  /** Base-case value per share. */
  readonly valuePerShare: Decimal;
  readonly low: Decimal;
  readonly high: Decimal;
  readonly currency: CurrencyCode;
  readonly asOf: PlainDate;
}

/**
 * Risk and reward from a security's latest valuation version (issue #192), for
 * the portfolio-fit check and the opportunity-cost ranking. Every figure is
 * null when that version has no price, no probabilities or predates #192.
 */
export interface LatestExpectedReturn {
  readonly securityId: string;
  readonly versionId: string;
  readonly versionNumber: number;
  readonly asOf: PlainDate;
  readonly currency: CurrencyCode;
  /** The price the version was compared with, per share. */
  readonly price: Decimal | null;
  readonly priceDate: PlainDate | null;
  /** Probability-weighted expected yearly return, as a fraction, by holding period in years (1, 3, 5). */
  readonly expectedYearlyReturn: Readonly<Record<number, Decimal>> | null;
  /** Fall from the price to the bear value, as a fraction of the price. */
  readonly downside: Decimal | null;
  /** Rise from the price to the bull value, as a fraction of the price. */
  readonly upside: Decimal | null;
  /** downside / upside; null when there is no upside or no price. */
  readonly downsideToUpside: Decimal | null;
  readonly riskTier: RiskTier | null;
  readonly riskTierReason: string | null;
}

export interface NewValuationVersion {
  readonly securityId: string;
  readonly asOf: PlainDate;
  /** DCF inputs, or explorer inputs (`method: "risked_nav"`). */
  readonly inputs: ValuationInputs | ExplorerInputs;
  readonly dataSnapshot: Record<string, unknown>;
  readonly notes?: string | null;
  readonly changeSummary?: string | null;
}

export class ValuationVersionError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ValuationVersionError";
  }
}

type Row = { version: typeof valuationVersions.$inferSelect; ticker: string; name: string; exchangeCode: string };

function toVersion(r: Row): ValuationVersion {
  const v = r.version;
  const common = {
    id: v.id,
    securityId: v.securityId,
    ticker: r.ticker,
    exchangeCode: r.exchangeCode,
    securityName: r.name,
    versionNumber: v.versionNumber,
    asOf: plainDate(v.asOf),
    currency: currency(v.currency),
    baseValuePerShare: toDecimal(v.baseValuePerShare),
    lowValuePerShare: toDecimal(v.lowValuePerShare),
    highValuePerShare: toDecimal(v.highValuePerShare),
    weightedValuePerShare: v.weightedValuePerShare === null ? null : toDecimal(v.weightedValuePerShare),
    dataSnapshot: v.dataSnapshot as Record<string, unknown>,
    notes: v.notes,
    changeSummary: v.changeSummary,
    createdAt: v.createdAt,
  };
  if (v.method === "risked_nav") return { ...common, method: "risked_nav", inputs: parseExplorerInputs(v.inputs), outputs: v.outputs as ExplorerOutputs };
  const inputs = parseValuationInputs(v.inputs);
  return { ...common, method: "dcf", inputs, outputs: readOutputs(inputs, v.outputs as ValuationOutputs) };
}

/** Parses and values either method's inputs; explorer inputs carry `method: "risked_nav"`. */
function valueInputs(raw: unknown) {
  if (typeof raw === "object" && raw !== null && (raw as { method?: unknown }).method === "risked_nav") {
    const inputs = parseExplorerInputs(raw);
    return { method: "risked_nav" as const, inputs, outputs: runExplorerValuation(inputs), forecasts: [] };
  }
  const inputs = parseValuationInputs(raw);
  const outputs = runValuation(inputs);
  return { method: "dcf" as const, inputs, outputs, forecasts: forecastRows(inputs, outputs) };
}

/**
 * Valuation versions for one user (issue #45). Every query filters by `userId`
 * (CLAUDE.md §4). Saving re-runs the deterministic valuation on the inputs, so
 * stored outputs always match the stored inputs; versions are immutable.
 */
export function valuationsRepository(db: Database, userId: string) {
  const select = () =>
    db
      .select({ version: valuationVersions, ticker: securities.ticker, name: securities.name, exchangeCode: exchanges.code })
      .from(valuationVersions)
      .innerJoin(securities, eq(valuationVersions.securityId, securities.id))
      .innerJoin(exchanges, eq(securities.exchangeId, exchanges.id));

  return {
    /** Values the inputs and stores them as the next version for the security, with forecasts and an audit entry. */
    async saveVersion(input: NewValuationVersion): Promise<ValuationVersion> {
      const { method, inputs, outputs, forecasts } = valueInputs(input.inputs);
      const id = await db.transaction(async (tx) => {
        const [{ latest } = { latest: null }] = await tx
          .select({ latest: max(valuationVersions.versionNumber) })
          .from(valuationVersions)
          .where(and(eq(valuationVersions.userId, userId), eq(valuationVersions.securityId, input.securityId)));
        const versionNumber = (latest ?? 0) + 1;
        const changeSummary = input.changeSummary?.trim() || null;
        if (versionNumber > 1 && !changeSummary) throw new ValuationVersionError("Say what changed since the previous version.");
        const [row] = await tx
          .insert(valuationVersions)
          .values({
            userId,
            securityId: input.securityId,
            versionNumber,
            method,
            asOf: input.asOf,
            currency: inputs.currency,
            baseValuePerShare: outputs.scenarios.base.valuePerShare,
            lowValuePerShare: outputs.low,
            highValuePerShare: outputs.high,
            weightedValuePerShare: outputs.weightedValuePerShare,
            inputs,
            outputs,
            dataSnapshot: input.dataSnapshot,
            notes: input.notes?.trim() || null,
            changeSummary,
          })
          .returning();
        // Explorer versions forecast no yearly results, so they store no forecast rows.
        if (forecasts.length > 0) await tx.insert(valuationForecasts).values(forecasts.map((f) => ({ ...f, userId, versionId: row!.id })));
        await tx.insert(auditLog).values({
          userId,
          actor: "user",
          action: "create",
          entityType: "valuation_versions",
          entityId: row!.id,
          after: { securityId: row!.securityId, versionNumber, method, asOf: row!.asOf, baseValuePerShare: row!.baseValuePerShare, currency: row!.currency },
        });
        return row!.id;
      });
      return (await this.getVersion(id))!;
    },

    async getVersion(id: string): Promise<ValuationVersion | null> {
      const [row] = await select().where(and(eq(valuationVersions.userId, userId), eq(valuationVersions.id, id)));
      return row ? toVersion(row) : null;
    },

    /** Every version for one security, newest first. */
    async listVersions(securityId: string): Promise<ValuationVersion[]> {
      const rows = await select()
        .where(and(eq(valuationVersions.userId, userId), eq(valuationVersions.securityId, securityId)))
        .orderBy(desc(valuationVersions.versionNumber));
      return rows.map(toVersion);
    },

    /** The newest version of each of these securities, in one read. A security never valued is absent. */
    async latestOf(securityIds: readonly string[]): Promise<Map<string, ValuationVersion>> {
      if (securityIds.length === 0) return new Map();
      const rows = await select()
        .where(and(eq(valuationVersions.userId, userId), inArray(valuationVersions.securityId, [...securityIds])))
        .orderBy(desc(valuationVersions.versionNumber));
      const out = new Map<string, ValuationVersion>();
      for (const r of rows) if (!out.has(r.version.securityId)) out.set(r.version.securityId, toVersion(r));
      return out;
    },

    /** The newest version of each valued security, newest first. */
    async listLatest(): Promise<ValuationVersion[]> {
      const rows = await select().where(eq(valuationVersions.userId, userId)).orderBy(desc(valuationVersions.createdAt), desc(valuationVersions.versionNumber));
      const seen = new Set<string>();
      return rows.filter((r) => !seen.has(r.version.securityId) && seen.add(r.version.securityId)).map(toVersion);
    },

    /** Latest base-case intrinsic value per security, keyed by security id. */
    async latestIntrinsicValues(securityIds?: readonly string[]): Promise<Map<string, LatestIntrinsicValue>> {
      const rows = await db
        .select({
          securityId: valuationVersions.securityId,
          versionId: valuationVersions.id,
          versionNumber: valuationVersions.versionNumber,
          value: valuationVersions.baseValuePerShare,
          low: valuationVersions.lowValuePerShare,
          high: valuationVersions.highValuePerShare,
          currency: valuationVersions.currency,
          asOf: valuationVersions.asOf,
        })
        .from(valuationVersions)
        .where(eq(valuationVersions.userId, userId))
        .orderBy(desc(valuationVersions.versionNumber));
      const result = new Map<string, LatestIntrinsicValue>();
      for (const r of rows) {
        if (result.has(r.securityId) || (securityIds && !securityIds.includes(r.securityId))) continue;
        result.set(r.securityId, {
          securityId: r.securityId,
          versionId: r.versionId,
          versionNumber: r.versionNumber,
          valuePerShare: toDecimal(r.value),
          low: toDecimal(r.low),
          high: toDecimal(r.high),
          currency: currency(r.currency),
          asOf: plainDate(r.asOf),
        });
      }
      return result;
    },

    /** The bear-scenario value per share of the latest version per security (versions without scenarios are skipped). */
    async latestBearValues(): Promise<Map<string, { versionId: string; versionNumber: number; asOf: PlainDate; currency: CurrencyCode; bearValue: Decimal }>> {
      const rows = await db
        .selectDistinctOn([valuationVersions.securityId], {
          securityId: valuationVersions.securityId,
          versionId: valuationVersions.id,
          versionNumber: valuationVersions.versionNumber,
          asOf: valuationVersions.asOf,
          currency: valuationVersions.currency,
          outputs: valuationVersions.outputs,
        })
        .from(valuationVersions)
        .where(eq(valuationVersions.userId, userId))
        .orderBy(asc(valuationVersions.securityId), desc(valuationVersions.versionNumber));
      const result = new Map<string, { versionId: string; versionNumber: number; asOf: PlainDate; currency: CurrencyCode; bearValue: Decimal }>();
      for (const r of rows) {
        const bear = (r.outputs as { scenarios?: { bear?: { valuePerShare?: string } } } | null)?.scenarios?.bear?.valuePerShare;
        if (!bear) continue;
        result.set(r.securityId, { versionId: r.versionId, versionNumber: r.versionNumber, asOf: plainDate(r.asOf), currency: currency(r.currency), bearValue: toDecimal(bear) });
      }
      return result;
    },

    /** Expected returns, downside and risk tier from the latest version per security, keyed by security id. */
    async latestExpectedReturns(securityIds?: readonly string[]): Promise<Map<string, LatestExpectedReturn>> {
      const rows = await db
        .select({
          securityId: valuationVersions.securityId,
          versionId: valuationVersions.id,
          versionNumber: valuationVersions.versionNumber,
          asOf: valuationVersions.asOf,
          method: valuationVersions.method,
          currency: valuationVersions.currency,
          inputs: valuationVersions.inputs,
          outputs: valuationVersions.outputs,
        })
        .from(valuationVersions)
        .where(securityIds ? and(eq(valuationVersions.userId, userId), inArray(valuationVersions.securityId, [...securityIds])) : eq(valuationVersions.userId, userId))
        .orderBy(desc(valuationVersions.versionNumber));
      const result = new Map<string, LatestExpectedReturn>();
      for (const r of rows) {
        if (result.has(r.securityId)) continue;
        // Both methods store riskTier on the inputs and the same price shape on the outputs.
        const inputs = r.inputs as Partial<Pick<ValuationInputs, "riskTier" | "riskTierReason">>;
        const price = (r.method === "dcf" ? readOutputs(parseValuationInputs(r.inputs), r.outputs as ValuationOutputs) : (r.outputs as Pick<ValuationOutputs, "price">)).price;
        const d = price?.downsideToUpside;
        result.set(r.securityId, {
          securityId: r.securityId,
          versionId: r.versionId,
          versionNumber: r.versionNumber,
          asOf: plainDate(r.asOf),
          currency: currency(r.currency),
          price: price ? toDecimal(price.price) : null,
          priceDate: price?.priceDate ? plainDate(price.priceDate) : null,
          expectedYearlyReturn: price?.expectedReturns ? Object.fromEntries(price.expectedReturns.map((h) => [h.years, toDecimal(h.annualReturn)])) : null,
          downside: d ? toDecimal(d.downside) : null,
          upside: d ? toDecimal(d.upside) : null,
          downsideToUpside: d?.ratio ? toDecimal(d.ratio) : null,
          riskTier: inputs.riskTier ?? null,
          riskTierReason: inputs.riskTierReason ?? null,
        });
      }
      return result;
    },
  };
}

export type ValuationsRepository = ReturnType<typeof valuationsRepository>;
