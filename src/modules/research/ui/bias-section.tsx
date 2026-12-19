import type { Db } from "@/core/db/client";
import type { BearCaseRow } from "@/core/db/repositories/bear-cases";
import type { DecisionRow, NoteRow, ThesisRow } from "@/core/db/repositories/journal";
import { portfolioRepository } from "@/core/db/repositories/portfolio";
import { pricesRepository } from "@/core/db/repositories/prices";
import type { ReportListItem } from "@/core/db/repositories/research";
import { valuationsRepository } from "@/core/db/repositories/valuations";
import { dateInTimeZone, plainDate, toDecimal, type PlainDate } from "@/core/finance";
import { BIAS_LABELS, biasChecks, type BiasInputs } from "@/core/research/bias-checks";

const SYDNEY = "Australia/Sydney";
const day = (t: Date) => dateInTimeZone(t, SYDNEY);

/**
 * Bias checks for one security (issue #197): flags from ollie's own theses,
 * decisions, trades and the stored prices, each with the records behind it.
 */
export async function BiasSection({
  db,
  userId,
  securityId,
  today,
  theses,
  decisions,
  notes,
  bearCases,
  researchVersions,
}: {
  db: Db;
  userId: string;
  securityId: string;
  today: PlainDate;
  theses: readonly ThesisRow[];
  decisions: readonly DecisionRow[];
  notes: readonly NoteRow[];
  bearCases: readonly BearCaseRow[];
  researchVersions: ReportListItem["versions"];
}) {
  const [trades, valuations] = await Promise.all([portfolioRepository(db, userId).buysOfSecurity(securityId), valuationsRepository(db, userId).listVersions(securityId)]);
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
  const closes = dates.length === 0 ? [] : await pricesRepository(db).closesBetween([securityId], dates[0]!, today);
  const flags = biasChecks({ ...input, closes: closes.map((c) => ({ date: c.date, close: c.close })) });

  return (
    <section aria-labelledby="bias-checks" className="flex flex-col gap-3">
      <h2 id="bias-checks" className="text-lg font-semibold">
        Bias checks
      </h2>
      <p className="text-sm text-muted">
        Rules over your own theses, decisions and trades against stored prices. A flag is a prompt to look again, not a verdict.
      </p>
      {flags.length === 0 ? (
        <p className="text-sm">No flags.</p>
      ) : (
        <ul className="flex flex-col gap-2 text-sm">
          {flags.map((f) => (
            <li key={`${f.kind}-${f.records.join("-")}`} className="border-l-2 border-amber-500 pl-3">
              <strong>{BIAS_LABELS[f.kind]}</strong> <span className="text-muted">({f.on})</span>
              <p>{f.message}</p>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
