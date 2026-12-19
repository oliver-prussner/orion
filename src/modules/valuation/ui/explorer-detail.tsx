import { SCENARIO_NAMES, toDecimal } from "@/core/finance";
import type { ExplorerValuationVersion } from "@/core/db/repositories/valuations";
import { SCENARIO_LABELS } from "../services/form-fields";

const percent = (value: string | null | undefined, dp = 1) => (value == null ? "n/a" : `${toDecimal(value).times(100).toFixed(dp)}%`);
const amount = (value: string) => toDecimal(value).toFixed(1);
function perShare(value: string, currency: string): string {
  const d = toDecimal(value);
  return `${currency} ${d.toFixed(d.abs().lessThan(1) ? 3 : 2)}`;
}

/** A saved explorer version (issue #198): risked value of each project, the three scenarios and the price comparison. */
export function ExplorerDetail({ version: v, riskAndReward }: { version: ExplorerValuationVersion; riskAndReward: React.ReactNode }) {
  const o = v.outputs;
  const i = v.inputs;
  const c = v.currency;
  const unitName = i.unit === "1000000" ? "millions" : i.unit === "1000" ? "thousands" : "units";
  const base = o.scenarios.base;
  return (
    <article aria-labelledby="version-heading" className="flex flex-col gap-6">
      <header>
        <h3 id="version-heading" className="text-lg font-semibold">
          Version {v.versionNumber}, as of {v.asOf}
        </h3>
        <p className="text-sm text-muted">Explorer valuation: projects risked by their chance of being developed.</p>
        {v.changeSummary && <p className="text-sm text-muted">Changed: {v.changeSummary}</p>}
      </header>

      <dl className="grid gap-3 sm:grid-cols-4">
        {SCENARIO_NAMES.map((s) => (
          <div key={s} className="rounded-lg border border-border p-3">
            <dt className="text-sm text-muted">{SCENARIO_LABELS[s]} value per share</dt>
            <dd className="text-lg font-semibold">{perShare(o.scenarios[s].valuePerShare, c)}</dd>
          </div>
        ))}
        <div className="rounded-lg border border-border p-3">
          <dt className="text-sm text-muted">Probability-weighted</dt>
          <dd className="text-lg font-semibold">{o.weightedValuePerShare ? perShare(o.weightedValuePerShare, c) : "No weights given"}</dd>
        </div>
      </dl>
      <p className="text-sm text-muted">Bear: every project fails. Base: each project at your chance. Bull: every project is built.</p>
      {SCENARIO_NAMES.some((s) => toDecimal(o.scenarios[s].navPerShare).isNegative()) && (
        <p className="text-sm">
          In at least one case borrowings and costs exceed what the projects and cash are worth, so that value is shown as zero: shareholders cannot lose more than
          their shares.
        </p>
      )}

      <section aria-labelledby="projects-heading">
        <h4 id="projects-heading" className="mb-2 font-medium">
          Projects ({c} {unitName})
        </h4>
        <table className="text-left text-sm">
          <caption className="sr-only">Projects, value if developed and chance of development</caption>
          <thead className="text-muted">
            <tr>
              <th className="py-1 pr-4 font-normal">Project</th>
              <th className="py-1 pr-4 font-normal">Value if developed</th>
              <th className="py-1 pr-4 font-normal">Chance</th>
              <th className="py-1 pr-4 font-normal">Risked value</th>
              <th className="py-1 pr-4 font-normal">Basis</th>
            </tr>
          </thead>
          <tbody>
            {i.assets.map((a) => (
              <tr key={a.name} className="border-t border-border">
                <th scope="row" className="py-1 pr-4 font-normal">
                  {a.name}
                </th>
                <td className="py-1 pr-4">{amount(a.unriskedValue)}</td>
                <td className="py-1 pr-4">{percent(a.probability, 0)}</td>
                <td className="py-1 pr-4">{amount(toDecimal(a.unriskedValue).times(a.probability).toString())}</td>
                <td className="py-1 pr-4 text-muted">{a.rationale || "No basis given"}</td>
              </tr>
            ))}
          </tbody>
        </table>
        <ul className="mt-2 flex flex-col gap-1 text-sm">
          <li>
            Base case: risked projects {amount(base.riskedAssetValue)} plus cash {amount(i.cash)}, less borrowings {amount(i.debt)} and head office costs{" "}
            {amount(i.corporateCosts)}, gives {amount(base.netAssetValue)} ({c} {unitName}).
          </li>
          {toDecimal(i.fundingNeeded).greaterThan(0) && (
            <li>
              Cash still to raise: {amount(i.fundingNeeded)} at {i.issuePrice ? perShare(i.issuePrice, c) : "the assumed price"} a share, about{" "}
              {toDecimal(base.newShares).toFixed(0)} new shares, so existing holders keep {percent(toDecimal(1).minus(base.dilution).toString())} of the company.
            </li>
          )}
          <li className="text-muted">Balance sheet from: {i.balanceSource}</li>
        </ul>
      </section>

      {o.price && (
        <section aria-labelledby="price-heading">
          <h4 id="price-heading" className="mb-2 font-medium">
            Against the price
          </h4>
          <ul className="flex flex-col gap-1 text-sm">
            <li>
              Price {perShare(o.price.price, c)}
              {o.price.priceDate && ` on ${o.price.priceDate}`}
            </li>
            <li>
              Margin of safety (base case): {percent(o.price.marginOfSafety)}; upside {percent(o.price.upside)} (bear {percent(o.price.bearUpside)}, bull{" "}
              {percent(o.price.bullUpside)})
            </li>
            <li>
              Entry price for a {percent(i.requiredMarginOfSafety, 0)} margin of safety: {perShare(o.price.entryPrice, c)}
            </li>
            {o.price.downsideToUpside && (
              <li>
                Downside to the bear value {percent(o.price.downsideToUpside.downside)} against upside to the bull value {percent(o.price.downsideToUpside.upside)}
                {o.price.downsideToUpside.ratio ? ` (downside-to-upside ${toDecimal(o.price.downsideToUpside.ratio).toFixed(2)})` : " (no upside even in the bull case)"}
              </li>
            )}
          </ul>
          {riskAndReward}
        </section>
      )}

      <section aria-labelledby="assumptions-heading">
        <h4 id="assumptions-heading" className="mb-2 font-medium">
          Notes
        </h4>
        {v.notes ? <p className="whitespace-pre-line text-sm">{v.notes}</p> : <p className="text-sm text-muted">No notes.</p>}
        <p className="mt-2 text-xs text-muted">
          Limitations: chances are your judgement; projects are treated as independent; values are today&apos;s, with no timing or discounting beyond what each project
          value already includes. All maths runs in Orion&apos;s tested finance library from the stored inputs, so this version can be reproduced exactly.
        </p>
      </section>
    </article>
  );
}
