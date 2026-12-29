import { ResultForm } from "@/lib/ui/result-form";
import { recordOutcomeAction, recordOutcomesFromStatementsAction, writeRetrospectiveAction } from "./retrospective-actions";

const field = "w-full rounded border border-border bg-transparent p-2 text-sm";
const input = "rounded border border-border bg-transparent px-2 py-1.5";
const label = "flex flex-col gap-1 text-sm";

export function RecordFromStatements({ securityId, providers }: { securityId: string; providers: readonly string[] }) {
  return (
    <ResultForm action={recordOutcomesFromStatementsAction} className="flex flex-wrap items-end gap-2" button="Record results from stored statements">
      <input type="hidden" name="securityId" value={securityId} />
      {providers.length === 1 ? (
        <input type="hidden" name="provider" value={providers[0]} />
      ) : (
        <label className={label}>
          Statements from
          <select name="provider" className={input}>
            {providers.map((p) => (
              <option key={p} value={p}>
                {p}
              </option>
            ))}
          </select>
        </label>
      )}
    </ResultForm>
  );
}

const METRICS = [
  ["revenue", "Revenue"],
  ["ebit", "EBIT"],
  ["free_cash_flow", "Free cash flow"],
] as const;

export function OutcomeForm({ securityId, currency }: { securityId: string; currency: string }) {
  return (
    <ResultForm action={recordOutcomeAction} label="Record a reported result" className="flex flex-col gap-2" button="Record result">
      <input type="hidden" name="securityId" value={securityId} />
      <div className="flex flex-wrap gap-3">
        <label className={label}>
          Financial year
          <input name="fiscalPeriod" required placeholder="FY2027" maxLength={20} className={`${input} w-28`} />
        </label>
        <label className={label}>
          Period end
          <input name="periodEnd" type="date" required className={input} />
        </label>
        <label className={label}>
          Metric
          <select name="metric" className={input}>
            {METRICS.map(([value, text]) => (
              <option key={value} value={value}>
                {text}
              </option>
            ))}
          </select>
        </label>
        <label className={label}>
          Reported (millions)
          <input name="valueMillions" required inputMode="decimal" placeholder="104.5" className={`${input} w-28`} />
        </label>
        <label className={label}>
          Currency
          <input name="currency" required defaultValue={currency} maxLength={3} className={`${input} w-20`} />
        </label>
      </div>
      <label className={label}>
        Source
        <input name="description" required maxLength={500} placeholder="FY2027 annual report, page 12" className={field} />
      </label>
      <label className={label}>
        Link (optional)
        <input name="url" type="url" placeholder="https://" className={field} />
      </label>
      <label className={label}>
        Reason for correcting an earlier figure (only when correcting)
        <input name="correctionReason" maxLength={4000} className={field} />
      </label>
    </ResultForm>
  );
}

export interface Choice {
  id: string;
  label: string;
}

export function RetrospectiveForm({ securityId, today, decisions, valuations }: { securityId: string; today: string; decisions: readonly Choice[]; valuations: readonly Choice[] }) {
  return (
    <ResultForm action={writeRetrospectiveAction} label="Write a retrospective" className="flex flex-col gap-2" button="Save retrospective" after={<p className="text-xs text-muted">Retrospectives are a permanent record; write a new one rather than editing.</p>}>
      <input type="hidden" name="securityId" value={securityId} />
      <div className="flex flex-wrap gap-3">
        <label className={label}>
          About decision
          <select name="decisionId" defaultValue="" className={input}>
            <option value="">The company overall</option>
            {decisions.map((d) => (
              <option key={d.id} value={d.id}>
                {d.label}
              </option>
            ))}
          </select>
        </label>
        <label className={label}>
          Valuation checked
          <select name="valuationVersionId" defaultValue={valuations[0]?.id ?? ""} className={input}>
            <option value="">None</option>
            {valuations.map((v) => (
              <option key={v.id} value={v.id}>
                {v.label}
              </option>
            ))}
          </select>
        </label>
        <label className={label}>
          Written on
          <input name="writtenOn" type="date" required defaultValue={today} className={input} />
        </label>
      </div>
      <label className={label}>
        What went right
        <textarea name="wentRight" rows={2} maxLength={4000} className={field} />
      </label>
      <label className={label}>
        What went wrong
        <textarea name="wentWrong" rows={2} maxLength={4000} className={field} />
      </label>
      <label className={label}>
        Which assumptions failed
        <textarea name="failedAssumptions" rows={2} maxLength={4000} className={field} />
      </label>
      <label className={label}>
        Lessons
        <textarea name="lessons" required rows={3} maxLength={4000} className={field} />
      </label>
    </ResultForm>
  );
}
