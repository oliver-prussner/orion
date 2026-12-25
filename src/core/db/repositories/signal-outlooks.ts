import { and, asc, eq, isNull, sql } from "drizzle-orm";
import type { PgDatabase, PgQueryResultHKT } from "drizzle-orm/pg-core";
import { z } from "zod";
import { OUTLOOK_HORIZONS_MONTHS, plainDate, toDecimal, type Decimal, type OutlookEstimate, type OutlookHorizon, type PlainDate, type RecordedOutlook } from "@/core/finance";
import * as schema from "../schema";
import { auditLog, exchanges, ideaSignals, securities, signalOutlooks } from "../schema";

type Database = PgDatabase<PgQueryResultHKT, typeof schema>;

const decimalText = z.string().transform((v) => toDecimal(v));
const EstimateRows = z.array(
  z.object({
    months: z.number().refine((m): m is OutlookHorizon => (OUTLOOK_HORIZONS_MONTHS as readonly number[]).includes(m)),
    expected: decimalText,
    low50: decimalText,
    high50: decimalText,
    low80: decimalText,
    high80: decimalText,
    beatProbability: decimalText,
  }),
);

export const OutlookBasisSchema = z.object({
  finding: z.string(),
  caution: z.string(),
  source: z.object({ label: z.string(), url: z.string() }).nullable(),
  /** Orion's own settled results used in the estimate, per horizon; empty until there are enough. */
  ownResults: z.array(z.object({ months: z.number(), measured: z.number(), averageExcess: z.string() })),
  /** Orion's test of the rule on past data (D-059), when it set the centre; missing on older estimates. */
  backtest: z.object({ summary: z.string(), period: z.string() }).optional(),
});
export type OutlookBasis = z.infer<typeof OutlookBasisSchema>;

export interface NewSignalOutlook {
  readonly signalId: string;
  readonly method: string;
  readonly madeOn: PlainDate;
  readonly volatility: Decimal;
  readonly volatilityBasis: "own_prices" | "assumed";
  readonly estimates: readonly OutlookEstimate[];
  readonly basis: OutlookBasis;
  readonly benchmarkSecurityId: string | null;
  readonly benchmarkLabel: string | null;
}

export interface StoredSignalOutlook extends RecordedOutlook {
  readonly signalId: string;
  readonly exchangeCode: string;
  readonly summary: string;
  readonly firstAvailableOn: PlainDate;
  readonly volatility: Decimal;
  readonly volatilityBasis: "own_prices" | "assumed";
  readonly basis: OutlookBasis;
  readonly benchmarkLabel: string | null;
}

export interface SignalWithoutOutlook {
  readonly signalId: string;
  readonly securityId: string;
  readonly kind: string;
  readonly direction: "opportunity" | "warning";
  readonly exchangeCode: string;
  readonly ticker: string;
  readonly recordedAt: Date;
}

/** Outcome estimates of one user's signals (D-054). Every query filters by `userId`; rows are immutable. */
export function signalOutlooksRepository(db: Database, userId: string) {
  return {
    /** Signals that have no estimate yet, oldest first. */
    async waiting(): Promise<SignalWithoutOutlook[]> {
      const rows = await db
        .select({ s: ideaSignals, exchangeCode: exchanges.code, ticker: securities.ticker })
        .from(ideaSignals)
        .innerJoin(securities, eq(securities.id, ideaSignals.securityId))
        .innerJoin(exchanges, eq(exchanges.id, securities.exchangeId))
        .leftJoin(signalOutlooks, eq(signalOutlooks.signalId, ideaSignals.id))
        .where(and(eq(ideaSignals.userId, userId), isNull(signalOutlooks.id)))
        .orderBy(asc(ideaSignals.createdAt));
      return rows.map(({ s, exchangeCode, ticker }) => ({ signalId: s.id, securityId: s.securityId, kind: s.kind, direction: s.direction as "opportunity" | "warning", exchangeCode, ticker, recordedAt: s.createdAt }));
    },

    /** Writes an estimate once per signal; a second one is ignored. */
    async record(o: NewSignalOutlook): Promise<boolean> {
      return db.transaction(async (tx) => {
        const [row] = await tx
          .insert(signalOutlooks)
          .values({
            userId,
            signalId: o.signalId,
            method: o.method,
            madeOn: o.madeOn,
            volatility: o.volatility.toString(),
            volatilityBasis: o.volatilityBasis,
            estimates: o.estimates.map((e) => ({
              months: e.months,
              expected: e.expected.toString(),
              low50: e.low50.toString(),
              high50: e.high50.toString(),
              low80: e.low80.toString(),
              high80: e.high80.toString(),
              beatProbability: e.beatProbability.toString(),
            })),
            basis: OutlookBasisSchema.parse(o.basis),
            benchmarkSecurityId: o.benchmarkSecurityId,
            benchmarkLabel: o.benchmarkLabel,
          })
          .onConflictDoNothing()
          .returning({ id: signalOutlooks.id });
        if (!row) return false;
        await tx.insert(auditLog).values({ userId, actor: "system", action: "create", entityType: "signal_outlooks", entityId: row.id, after: { signalId: o.signalId, method: o.method, madeOn: o.madeOn } });
        return true;
      });
    },

    /** Every estimate, oldest first; optionally one security's. */
    async list(securityId?: string): Promise<StoredSignalOutlook[]> {
      const rows = await db
        .select({ o: signalOutlooks, s: ideaSignals, ticker: securities.ticker, exchangeCode: exchanges.code })
        .from(signalOutlooks)
        .innerJoin(ideaSignals, eq(ideaSignals.id, signalOutlooks.signalId))
        .innerJoin(securities, eq(securities.id, ideaSignals.securityId))
        .innerJoin(exchanges, eq(exchanges.id, securities.exchangeId))
        .where(and(eq(signalOutlooks.userId, userId), securityId ? eq(ideaSignals.securityId, securityId) : sql`true`))
        .orderBy(asc(signalOutlooks.madeOn), asc(signalOutlooks.createdAt));
      return rows.map(({ o, s, ticker, exchangeCode }) => ({
        id: o.id,
        signalId: o.signalId,
        securityId: s.securityId,
        code: ticker,
        exchangeCode,
        kind: s.kind,
        direction: s.direction as "opportunity" | "warning",
        summary: s.summary,
        firstAvailableOn: plainDate(s.firstAvailableOn),
        madeOn: plainDate(o.madeOn),
        volatility: toDecimal(o.volatility),
        volatilityBasis: o.volatilityBasis as "own_prices" | "assumed",
        estimates: EstimateRows.parse(o.estimates),
        basis: OutlookBasisSchema.parse(o.basis),
        benchmarkSecurityId: o.benchmarkSecurityId,
        benchmarkLabel: o.benchmarkLabel,
      }));
    },
  };
}

export type SignalOutlooksRepository = ReturnType<typeof signalOutlooksRepository>;
