import type { ReactNode } from "react";
import { parseCriterion, MAX_SCREEN_CRITERIA, ScreenError, type ScreenCriterion } from "@/core/research/discovery";
import { storedToTyped, typedToStored } from "../services/screen-units";
import { FIELD } from "./field";

/** The rules of a screen: read from the address, and the form that writes them. Shared by Discover and the US market scan. */

export type Params = Record<string, string | string[] | undefined>;
export const all = (v: string | string[] | undefined) => (v === undefined ? [] : Array.isArray(v) ? v : [v]);

/** The form sends `at`, typed the way people write it (15 for 15%). Links carry `min`, in stored units. */
export function readCriteria(params: Params, fieldOf: (code: string) => Pick<Field, "measure"> | undefined): { criteria: ScreenCriterion[]; problems: string[] } {
  const fields = all(params.field);
  const operators = all(params.op);
  const typed = all(params.at);
  const thresholds = all(params.min);
  const criteria: ScreenCriterion[] = [];
  const problems: string[] = [];
  for (let i = 0; i < Math.min(fields.length, MAX_SCREEN_CRITERIA); i++) {
    const field = fields[i]!;
    const threshold = typed.length > 0 ? typedToStored((typed[i] ?? "").trim(), fieldOf(field)?.measure) : (thresholds[i] ?? "").trim();
    if (!field || threshold === "") continue;
    try {
      const c = parseCriterion(`${field}:${operators[i] ?? "at_least"}:${threshold}`);
      if (!fieldOf(c.field)) throw new ScreenError(`Unknown field "${c.field}".`);
      criteria.push(c);
    } catch (e) {
      problems.push(e instanceof ScreenError ? e.message : "That rule could not be read.");
    }
  }
  return { criteria, problems };
}

export function ScreenForm({
  action,
  rows,
  fields,
  criteria,
  problems,
  hint,
  button,
  children,
}: {
  action: string;
  rows: number;
  fields: readonly Field[];
  criteria: readonly ScreenCriterion[];
  problems: readonly string[];
  hint: string;
  button: string;
  /** More choices under the rules, such as hidden fields or a filter. */
  children?: ReactNode;
}) {
  return (
    <>
      <form action={action} className="card flex flex-col gap-4 p-4 text-sm">
        <Rule i={0} fields={fields} criterion={criteria[0]} />
        <details open={criteria.length > 1}>
          <summary className="flex min-h-11 items-center text-[0.9375rem] font-semibold">Add more rules</summary>
          <div className="flex flex-col gap-4 pt-1">
            {Array.from({ length: rows - 1 }, (_, i) => (
              <Rule key={i} i={i + 1} fields={fields} criterion={criteria[i + 1]} />
            ))}
          </div>
        </details>
        <p className="text-muted">{hint}</p>
        {children}
        <button type="submit" className="btn-primary w-full md:w-auto md:self-start">
          {button}
        </button>
      </form>
      {problems.length > 0 && (
        <div role="alert" className="mt-3 text-[0.9375rem] text-negative">
          {problems.map((p) => (
            <p key={p}>{p}</p>
          ))}
        </div>
      )}
      {criteria.length > 0 && (
        <dl className="mt-3 flex flex-col gap-1 text-sm text-muted">
          {criteria.map((c) => {
            const field = fields.find((f) => f.code === c.field);
            return (
              <div key={c.field + c.operator}>
                <dt className="inline font-medium">{field?.label}: </dt>
                <dd className="inline">{field?.definition}</dd>
              </div>
            );
          })}
        </dl>
      )}
    </>
  );
}

interface Field {
  readonly code: string;
  readonly label: string;
  readonly definition: string;
  readonly measure: string;
}

function Rule({ i, fields, criterion }: { i: number; fields: readonly Field[]; criterion: ScreenCriterion | undefined }) {
  return (
    <fieldset className="grid min-w-0 grid-cols-2 gap-x-3 gap-y-2 md:grid-cols-[2fr_1fr_1fr]">
      <legend className="sr-only">Rule {i + 1}</legend>
      <label className="col-span-full flex min-w-0 flex-col gap-1 md:col-span-1">
        <span>Figure<span className="sr-only"> {i + 1}</span></span>
        <select name="field" defaultValue={criterion?.field ?? ""} className={FIELD}>
          <option value="">None</option>
          {fields.map((f) => (
            <option key={f.code} value={f.code}>
              {f.label}
            </option>
          ))}
        </select>
      </label>
      <label className="flex min-w-0 flex-col gap-1">
        <span>Must be<span className="sr-only"> {i + 1}</span></span>
        <select name="op" defaultValue={criterion?.operator ?? "at_least"} className={FIELD}>
          <option value="at_least">at least</option>
          <option value="at_most">at most</option>
        </select>
      </label>
      <label className="flex min-w-0 flex-col gap-1">
        <span>This number<span className="sr-only"> {i + 1}</span></span>
        <input name="at" inputMode="decimal" defaultValue={criterion ? storedToTyped(criterion.threshold, fields.find((f) => f.code === criterion.field)?.measure) : ""} maxLength={20} className={FIELD} />
      </label>
    </fieldset>
  );
}

/** A results column: the figure, and the rule it had to meet. */
export function RuleHead({ label, rule }: { label: string; rule: string }) {
  return (
    <>
      <span className="ml-auto block max-w-36 leading-tight whitespace-normal">{label}</span> <span className="block text-foreground">{rule}</span>
    </>
  );
}
