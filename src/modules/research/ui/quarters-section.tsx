import type { Db } from "@/core/db/client";
import { financialStatementsRepository } from "@/core/db/repositories/financial-statements";
import { SEC_PROVIDER_ID } from "@/core/marketdata/adapters/sec-edgar";
import { Topic } from "@/lib/ui/kit";
import { PhoneTable } from "@/lib/ui/phone-table";
import { quartersView } from "../services/quarters";

/** Sales and margin quarter by quarter (D-109), so a turn shows before the yearly accounts. Nothing for a company that files no quarters. */
export async function QuartersSection({ db, securityId }: { db: Db; securityId: string }) {
  const view = quartersView(await financialStatementsRepository(db).listForSecurity(securityId, { provider: SEC_PROVIDER_ID }));
  if (!view) return null;
  return (
    <Topic id="quarters" title="Sales and margin by quarter" answer={view.answer}>
      <PhoneTable
        label="Quarters, newest first"
        columns={["Quarter", "Growth", "Margin", "Change", `Sales, ${view.currency} m`]}
        rows={view.rows.map((r) => ({ id: r.id, cells: [`${r.quarter}${r.derived ? " *" : ""}`.replaceAll(" ", "\u00a0"), r.salesGrowth, r.margin, r.marginChange, r.sales] }))}
      />
      <p className="text-sm text-muted">
        Growth is in sales, and change is in the margin, both against the same quarter a year earlier. Margin is operating profit as a share of sales. Each quarter is named by the month it ended. From the company&apos;s filings with the US regulator (SEC).
        {view.anyDerived && " * The year less its other three quarters, since companies seldom report the last one by itself."}
      </p>
    </Topic>
  );
}
