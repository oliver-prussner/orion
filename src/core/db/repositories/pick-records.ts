import { and, asc, eq } from "drizzle-orm";
import type { PgDatabase, PgQueryResultHKT } from "drizzle-orm/pg-core";
import { plainDate, toDecimal, type Decimal, type PlainDate, type RecordedPick } from "@/core/finance";
import * as schema from "../schema";
import { auditLog, pickRecords, securities } from "../schema";

type Database = PgDatabase<PgQueryResultHKT, typeof schema>;

export interface NewPickRecord {
  readonly rank: number;
  readonly securityId: string;
  readonly followed: "held" | "watched" | "found";
  readonly opportunityScore: Decimal;
  readonly action: string;
  readonly confidence: string;
  readonly price: Decimal;
  readonly priceDate: PlainDate;
  readonly currency: string;
  readonly buyBelow: Decimal | null;
  readonly riskRating: number | null;
  readonly topReason: string;
  readonly bearCase: string | null;
  readonly killCriterion: string | null;
  readonly benchmarkSecurityId: string | null;
  readonly benchmarkLabel: string | null;
}

export interface StoredPickRecord extends RecordedPick {
  readonly rank: number;
  readonly name: string;
  readonly followed: string;
  readonly opportunityScore: Decimal;
  readonly buyBelow: Decimal | null;
}

/**
 * Orion's recorded weekly picks for one user (D-052). Every query filters by
 * `userId` (CLAUDE.md §4). Rows are immutable: a week is recorded once.
 */
export function pickRecordsRepository(db: Database, userId: string) {
  return {
    async hasWeek(weekOf: PlainDate): Promise<boolean> {
      const rows = await db
        .select({ id: pickRecords.id })
        .from(pickRecords)
        .where(and(eq(pickRecords.userId, userId), eq(pickRecords.weekOf, weekOf)))
        .limit(1);
      return rows.length > 0;
    },

    /** Records a week's picks once; a second call for the same week adds nothing. Returns how many were added. */
    async recordWeek(weekOf: PlainDate, picks: readonly NewPickRecord[]): Promise<number> {
      if (picks.length === 0) return 0;
      return db.transaction(async (tx) => {
        const rows = await tx
          .insert(pickRecords)
          .values(
            picks.map((p) => ({
              userId,
              weekOf,
              rank: p.rank,
              securityId: p.securityId,
              followed: p.followed,
              opportunityScore: p.opportunityScore.toString(),
              action: p.action,
              confidence: p.confidence,
              price: p.price.toString(),
              priceDate: p.priceDate,
              currency: p.currency,
              buyBelow: p.buyBelow?.toString() ?? null,
              riskRating: p.riskRating,
              topReason: p.topReason,
              bearCase: p.bearCase,
              killCriterion: p.killCriterion,
              benchmarkSecurityId: p.benchmarkSecurityId,
              benchmarkLabel: p.benchmarkLabel,
            })),
          )
          .onConflictDoNothing()
          .returning({ id: pickRecords.id });
        if (rows.length > 0) {
          await tx.insert(auditLog).values({
            userId,
            actor: "system",
            action: "create",
            entityType: "pick_records",
            entityId: rows[0]!.id,
            after: { weekOf, picks: rows.length },
            context: "Weekly picks recorded",
          });
        }
        return rows.length;
      });
    },

    /** Every recorded pick, oldest week first, then by rank. */
    async list(): Promise<StoredPickRecord[]> {
      const rows = await db
        .select({ r: pickRecords, ticker: securities.ticker, name: securities.name })
        .from(pickRecords)
        .innerJoin(securities, eq(securities.id, pickRecords.securityId))
        .where(eq(pickRecords.userId, userId))
        .orderBy(asc(pickRecords.weekOf), asc(pickRecords.rank));
      return rows.map(({ r, ticker, name }) => ({
        id: r.id,
        securityId: r.securityId,
        code: ticker,
        name,
        rank: r.rank,
        followed: r.followed,
        weekOf: plainDate(r.weekOf),
        entryDate: plainDate(r.priceDate),
        entryPrice: toDecimal(r.price),
        currency: r.currency,
        opportunityScore: toDecimal(r.opportunityScore),
        buyBelow: r.buyBelow === null ? null : toDecimal(r.buyBelow),
        benchmarkSecurityId: r.benchmarkSecurityId,
        benchmarkLabel: r.benchmarkLabel,
        topReason: r.topReason,
        bearCase: r.bearCase,
        provenWrongIf: r.killCriterion,
      }));
    },
  };
}

export type PickRecordsRepository = ReturnType<typeof pickRecordsRepository>;
