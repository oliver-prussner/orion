import type { ReactNode } from "react";
import type { DcfValuationVersion, ExplorerValuationVersion, ValuationVersion } from "@/core/db/repositories/valuations";
import { groupDigits, RATIO_DEFINITIONS, SCENARIO_NAMES, toDecimal } from "@/core/finance";
import { milestoneValue, type ExplorerMilestones } from "@/core/valuation/explorer-inputs";
import { Section, Topic, Topics } from "@/lib/ui/kit";
import { PhoneTable } from "@/lib/ui/phone-table";
import { SCENARIO_LABELS } from "../services/form-fields";
import { amount, percent, shareText, unitName } from "./format";

export interface HistoryPoint {
  readonly fiscalPeriod: string;
  readonly metric: string;
  readonly value: string | null;
}

/** How the value was reached: the forecast, the steps from it to a share, and how far it moves. */
export function VersionWorkings({ version: v, history }: { version: ValuationVersion; history: readonly HistoryPoint[] }) {
  return (
    <>
      {v.method === "risked_nav" ? <ExplorerWorkings version={v} /> : <DcfWorkings version={v} />}
      {history.length > 0 && <History history={history} />}
      <Section title="Notes">
        {v.notes ? <p className="max-w-prose text-[0.9375rem] leading-relaxed whitespace-pre-line">{v.notes}</p> : <p className="text-[0.9375rem] text-muted">No notes.</p>}
        <p className="mt-3 max-w-prose text-sm text-muted">
          {v.method === "risked_nav"
            ? "Limits: chances are your judgement; projects are treated as independent; values are today's, with no timing or discounting beyond what each project value already includes. "
            : "Limits: annual periods with the first forecast year a full year from the valuation date; a flat tax rate on EBIT; the final forecast year must be a steady state. "}
          All maths runs in Orion&apos;s tested finance library from the stored inputs, so this version can be reproduced exactly.
        </p>
      </Section>
    </>
  );
}

/** Steps down a column, like a receipt. The last one is the answer. */
function Steps({ label, steps }: { label: string; steps: readonly { label: string; value: string; detail?: ReactNode; total?: boolean }[] }) {
  return (
    <dl aria-label={label} className="card px-4 text-[0.9375rem]">
      {steps.map((s) => (
        <div key={s.label} className={`flex items-baseline justify-between gap-4 border-t py-2.5 first:border-t-0 ${s.total ? "border-border-strong font-semibold" : "border-border"}`}>
          <dt>
            {s.label}
            {s.detail && <span className="block text-[0.84375rem] font-normal text-muted">{s.detail}</span>}
          </dt>
          <dd className="figure shrink-0">{s.value}</dd>
        </div>
      ))}
    </dl>
  );
}

/** One value in the grid; the base case itself is boxed. */
function sensitivityCell(cell: { value: string } | { error: string }, isBase: boolean): ReactNode {
  if (!("value" in cell)) return "none";
  const text = toDecimal(cell.value).toFixed(2);
  return isBase ? <strong className="-mx-1.5 rounded bg-surface px-1.5 py-1 ring-1 ring-border-strong">{text}</strong> : text;
}

function DcfWorkings({ version: v }: { version: DcfValuationVersion }) {
  const o = v.outputs;
  const base = o.scenarios.base;
  const growth = o.sensitivity.columnVariable === "terminalGrowth";
  const rest = toDecimal(base.equityValue).minus(base.enterpriseValue).plus(base.netDebt);
  // The middle cell is the base case itself, when the grid is centred on it.
  const at = { row: o.sensitivity.rows.findIndex((r) => toDecimal(r).equals(v.inputs.scenarios.base.discountRate)), cell: (o.sensitivity.columns.length - 1) / 2 };
  return (
    <>
      <Section title="The forecast">
        <p className="mb-2.5 text-[0.9375rem] text-muted">
          The most likely case, in {v.currency} {unitName(v.inputs.unit)}.
        </p>
        <PhoneTable
          label="Most likely case, forecast and discounting"
          columns={["Year", "Revenue", "EBIT", "Free cash", "Worth today"]}
          rows={base.years.map((y) => ({ id: y.label, cells: [y.label, amount(y.revenue), amount(y.ebit), amount(y.freeCashFlow), amount(y.presentValue)] }))}
        />
      </Section>
      <Section title="From the forecast to a share">
        <Steps
          label="From the forecast to a share"
          steps={[
            { label: "Forecast years, worth today", value: amount(toDecimal(base.enterpriseValue).minus(base.presentValueOfTerminalValue)) },
            {
              label: "After the forecast, worth today",
              value: amount(base.presentValueOfTerminalValue),
              detail: `${percent(base.terminalShareOfEnterpriseValue, 0)} of the total. Same as ${base.impliedTerminalMultiple ? `${toDecimal(base.impliedTerminalMultiple).toFixed(1)}x EBITDA` : "an unknown multiple"} or ${percent(base.impliedTerminalGrowth)} growth forever.`,
            },
            { label: "The whole business", value: amount(base.enterpriseValue), total: true },
            { label: "Less net debt", value: amount(toDecimal(base.netDebt).negated()) },
            ...(rest.abs().lessThan("0.05") ? [] : [{ label: "Other claims and assets", value: amount(rest) }]),
            { label: "What shareholders own", value: amount(base.equityValue), total: true },
            { label: "Per share", value: shareText(base.valuePerShare, v.currency), total: true },
          ]}
        />
        <p className="mt-2.5 text-sm text-muted">
          Discount rate {percent(v.inputs.scenarios.base.discountRate)}.
          {o.wacc &&
            ` Built from a cost of equity of ${percent(o.wacc.costOfEquity)}, an after-tax cost of debt of ${percent(o.wacc.afterTaxCostOfDebt)} and ${percent(o.wacc.equityWeight)} equity, which gives ${percent(o.wacc.wacc)}.`}
        </p>
      </Section>
      <Section title="If the big assumptions are wrong">
        <p className="mb-2.5 text-[0.9375rem] text-muted">Most likely value per share, by discount rate (down) and {growth ? "growth after the forecast" : "sale multiple"} (across).</p>
        <PhoneTable
          label={`Value per share by discount rate and ${growth ? "terminal growth" : "exit multiple"}`}
          columns={["Rate", ...o.sensitivity.columns.map((col) => (growth ? percent(col) : `${col}x`))]}
          rows={o.sensitivity.cells.map((row, i) => ({ id: o.sensitivity.rows[i]!, cells: [percent(o.sensitivity.rows[i]), ...row.map((cell, j) => sensitivityCell(cell, i === at.row && j === at.cell))] }))}
        />
      </Section>
      <Section title="Every assumption">
        <Topics>
          {SCENARIO_NAMES.map((s) => {
            const c = v.inputs.scenarios[s];
            const last = c.years.at(-1);
            return (
              <Topic key={s} id={`assumes-${s}`} title={SCENARIO_LABELS[s]} answer={last ? `By ${last.label}: ${percent(last.revenueGrowth)} growth, ${percent(last.ebitMargin)} EBIT margin` : "No forecast years"}>
                <PhoneTable
                  label={`${SCENARIO_LABELS[s]}, assumptions by year`}
                  columns={["Year", "Growth", "EBIT margin", "Tax", "Capex"]}
                  rows={c.years.map((y) => ({ id: y.label, cells: [y.label, percent(y.revenueGrowth), percent(y.ebitMargin), percent(y.taxRate), percent(y.capexToRevenue)] }))}
                />
              </Topic>
            );
          })}
        </Topics>
      </Section>
    </>
  );
}

function ExplorerWorkings({ version: v }: { version: ExplorerValuationVersion }) {
  const i = v.inputs;
  const base = v.outputs.scenarios.base;
  return (
    <>
      <Section title="The projects">
        <p className="mb-2.5 text-[0.9375rem] text-muted">
          In {v.currency} {unitName(i.unit)}. Each is valued as if developed, then weighted by the chance it is.
        </p>
        <PhoneTable
          label="Projects, value if developed and chance of development"
          columns={["Project", "If developed", "Chance", "Weighted"]}
          rows={i.assets.map((a) => ({ id: a.name, cells: [a.name, amount(a.unriskedValue), percent(a.probability, 0), amount(toDecimal(a.unriskedValue).times(a.probability))], detail: a.rationale || "No basis given." }))}
        />
      </Section>
      {i.assets.map((a) => (a.milestones ? <Milestones key={`m-${a.name}`} name={a.name} milestones={a.milestones} /> : null))}
      <Section title="From the projects to a share">
        <Steps
          label="From the projects to a share"
          steps={[
            { label: "Weighted projects", value: amount(base.riskedAssetValue) },
            { label: "Cash", value: amount(i.cash) },
            { label: "Less borrowings", value: amount(toDecimal(i.debt).negated()) },
            { label: "Less head office costs", value: amount(toDecimal(i.corporateCosts).negated()) },
            { label: "What shareholders own", value: amount(base.netAssetValue), total: true },
            { label: "Per share, most likely", value: shareText(base.valuePerShare, v.currency), total: true },
          ]}
        />
        {toDecimal(i.fundingNeeded).greaterThan(0) && (
          <p className="mt-2.5 text-[0.9375rem]">
            Cash still to raise: {amount(i.fundingNeeded)} at {i.issuePrice ? shareText(i.issuePrice, v.currency) : "the assumed price"} a share, about {groupDigits(toDecimal(base.newShares), 0)} new shares, so
            existing holders keep {percent(toDecimal(1).minus(base.dilution))} of the company.
          </p>
        )}
        <p className="mt-2.5 text-sm text-muted">Balance sheet from: {i.balanceSource}</p>
      </Section>
    </>
  );
}

/** How a milestone project's value and chance were worked out (amounts in the version's unit). */
function Milestones({ name, milestones: m }: { name: string; milestones: ExplorerMilestones }) {
  const v = milestoneValue(name, m, toDecimal(1));
  return (
    <Section title={`${name}, step by step`}>
      <PhoneTable
        label={`${name}: milestones at ${percent(m.discountRate)} a year`}
        columns={["Phase", "Years", "Passes", "Reached", "Cost today", "Weighted cost"]}
        rows={m.phases.map((p, k) => ({
          id: p.name,
          cells: [p.name, p.yearsFromNow, percent(p.probability, 0), percent(v.phases[k]!.probabilityReached), amount(v.phases[k]!.presentCost), amount(v.phases[k]!.riskedCost)],
        }))}
      />
      <p className="mt-2.5 text-[0.9375rem]">
        Launch in {m.yearsToLaunch} years, worth {amount(m.valueAtLaunch)} then and {amount(v.presentLaunchValue)} today; chance of launch {percent(v.probabilityOfLaunch)}. Value if every phase passes{" "}
        {amount(v.unriskedValue)}; risk-adjusted value (rNPV) {amount(v.riskedValue)}. The chance in the projects table is the rNPV as a share of the value if every phase passes, so the
        most likely case equals the rNPV.
      </p>
    </Section>
  );
}

function History({ history }: { history: readonly HistoryPoint[] }) {
  const periods = [...new Set(history.map((h) => h.fiscalPeriod))];
  const metrics = [...new Set(history.map((h) => h.metric))];
  return (
    <Section title="What the company has reported">
      <PhoneTable
        label="Reported history"
        columns={["Measure", ...periods]}
        rows={metrics.map((m) => ({
          id: m,
          cells: [
            RATIO_DEFINITIONS.find((d) => d.code === m)?.label ?? m,
            ...periods.map((p) => {
              const value = history.find((h) => h.metric === m && h.fiscalPeriod === p)?.value;
              return value == null ? "none" : `${value}%`;
            }),
          ],
          detail: RATIO_DEFINITIONS.find((d) => d.code === m)?.definition,
        }))}
      />
    </Section>
  );
}
