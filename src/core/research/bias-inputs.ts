import type { PgDatabase, PgQueryResultHKT } from "drizzle-orm/pg-core";
import { bearCasesRepository } from "@/core/db/repositories/bear-cases";
import { journalRepository } from "@/core/db/repositories/journal";
import { portfolioRepository } from "@/core/db/repositories/portfolio";
import { pricesRepository } from "@/core/db/repositories/prices";
import { researchRepository } from "@/core/db/repositories/research";
import { valuationsRepository } from "@/core/db/repositories/valuations";
import type * as schema from "@/core/db/schema";
import { dateInTimeZone, plainDate, toDecimal, type PlainDate } from "@/core/finance";
import { biasChecks, type BiasFlag, type BiasInputs } from "./bias-checks";

type Database = PgDatabase<PgQueryResultHKT, typeof schema>;

const day = (t: Date) => dateInTimeZone(t, "Australia/Sydney");

/**
 * Loads ollie's records for one security and runs the bias checks (issue
 * #197). Shared by the research page and the weekly bias review automation.
 */
export async function biasFlagsFor(db: Database, userId: string, securityId: string, today: PlainDate): Promise<BiasFlag[]> {
  const journal = journalRepository(db, userId);
  const [theses, decisions, notes, bearCases, trades, valuations, reports] = await Promise.all([
    journal.thesisHistory(securityId),
    journal.decisions(securityId),
    journal.notes(securityId),
    bearCasesRepository(db, userId).list(securityId),
    portfolioRepository(db, userId).buysOfSecurity(securityId),
    valuationsRepository(db, userId).listVersions(securityId),
    researchRepository(db, userId).listReports(),
  ]);
  const researchVersions = reports.find((r) => r.security.id === securityId)?.versions ?? [];
  const input: Omit<BiasInputs, "closes"> = {
    theses: theses.map((t) => ({ id: t.id, versionNumber: t.versionNumber, createdOn: day(t.createdAt) })),
    buys: [
      ...trades.map((t) => ({ id: t.id, source: "trade" as const, date: plainDate(t.tradeDate), price: t.price === null ? null : toDecimal(t.price) })),
      ...decisions.filter((d) => d.action === "buy").map((d) => ({ id: d.id, source: "decision" as const, date: plainDate(d.decidedOn), price: null })),
    ],
    holds: decisions.filter((d) => d.action === "hold").map((d) => ({ id: d.id, decidedOn: plainDate(d.decidedOn) })),
    information: [
      ...researchVersions.map((v) => ({ kind: "research" as const, date: day(v.publishedAt ?? v.createdAt), label: `research v${v.versionNumber}` })),
      ...bearCases.map((b) => ({ kind: "bear_case" as const, date: day(b.createdAt), label: `bear case ${b.versionNumber}` })),
      ...valuations.map((v) => ({ kind: "valuation" as const, date: day(v.createdAt), label: `valuation v${v.versionNumber}` })),
      ...notes.map((n) => ({ kind: "note" as const, date: day(n.createdAt), label: "note" })),
    ],
  };
  const dates = [...input.theses.map((t) => t.createdOn), ...input.buys.map((b) => b.date), ...input.holds.map((h) => h.decidedOn)].sort();
  if (dates.length === 0) return [];
  const closes = await pricesRepository(db).closesBetween([securityId], dates[0]!, today);
  return biasChecks({ ...input, closes: closes.map((c) => ({ date: c.date, close: c.close })) });
}
