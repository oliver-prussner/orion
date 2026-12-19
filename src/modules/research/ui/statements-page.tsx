import Link from "next/link";
import { StatementsImportForm, StatementsTemplateForm } from "./statements-forms";

/**
 * Importing a company's financial statements from its annual report (issue
 * #188). No free source gives ASX statements (D-030), so they are copied in a
 * Claude chat and checked here before Orion stores them.
 */
export function StatementsPage() {
  return (
    <section className="mx-auto max-w-5xl px-6 py-10">
      <p className="text-sm">
        <Link href="/research" className="underline">
          Research
        </Link>
      </p>
      <h1 className="mt-2 text-2xl font-semibold tracking-tight">Financial statements from annual reports</h1>
      <p className="mt-2 max-w-3xl text-muted">
        For companies Orion has no statements source for, such as ASX listings. Claude copies the income statement, balance sheet and cash flow from the company&apos;s annual report;
        Orion checks them and stores them as company-reported figures, which ratios, valuations, comparisons and forecast checks then use. US companies get theirs from the SEC
        automatically.
      </p>
      <div className="mt-8 flex flex-col gap-10">
        <div>
          <h2 className="text-lg font-semibold">1. Make the instructions</h2>
          <p className="mb-3 mt-1 text-sm text-muted">One file per annual report: the year it covers and the comparative year printed beside it.</p>
          <StatementsTemplateForm />
        </div>
        <div>
          <h2 className="text-lg font-semibold">2. Check and import the file</h2>
          <p className="mb-3 mt-1 text-sm text-muted">
            Orion refuses a balance sheet that does not balance, subtotals larger than their totals, and periods that are not a full year, half or quarter. Compare the key figures with
            the report before you import. Importing a corrected file replaces those periods.
          </p>
          <StatementsImportForm />
        </div>
      </div>
    </section>
  );
}
