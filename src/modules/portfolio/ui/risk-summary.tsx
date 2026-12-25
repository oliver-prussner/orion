import Link from "next/link";
import { Decimal, type PlainDate } from "@/core/finance";
import { grouped } from "./exposure-table";
import { loadPortfolioStress, loadStressContext, type PortfolioDatabase, type PortfolioSnapshot } from "@/core/portfolio";

/** Portfolio-level risk at a glance (roadmap D2): the targeted scenario that hurts most, what drives it, and holdings that move together. */
export async function RiskSummary({ db, userId, today, snapshot }: { db: PortfolioDatabase; userId: string; today: PlainDate; snapshot: PortfolioSnapshot }) {
  const context = await loadStressContext(db, userId, today, snapshot);
  const stress = await loadPortfolioStress(db, userId, today, context);
  if (!stress) return null;
  return (
    <section aria-labelledby="risk-summary" className="rounded-lg border border-border p-4">
      <h2 id="risk-summary" className="text-lg font-semibold">
        Risk at a glance
      </h2>
      {stress.worst ? (
        <p className="mt-2 text-sm">
          Hardest-hitting scenario: <strong>{stress.worst.name}</strong>, {stress.worst.changePercent}% ({grouped(new Decimal(stress.worst.change), 2)} {stress.baseCurrency})
          {stress.worst.drivers.length > 0 && <>, mostly from {stress.worst.drivers.map((d) => `${d.code} (${d.sharePercent}%)`).join(", ")}</>}.
        </p>
      ) : (
        <p className="mt-2 text-sm">None of the targeted scenarios (one market, the Australian dollar, gold, interest rates) lowers the portfolio&rsquo;s value.</p>
      )}
      <p className="mt-1 text-sm">
        {stress.movesTogether.length > 0
          ? `Moving together over the last year: ${stress.movesTogether.map((g) => g.join(" + ")).join("; ")}.`
          : "No pair of holdings moved closely together over the last year (or too few prices are stored to tell)."}
      </p>
      <p className="mt-1 text-sm">
        <Link href="/portfolio/stress-test" className="underline">
          See every scenario and exposure
        </Link>
      </p>
    </section>
  );
}
