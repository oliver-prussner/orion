"use client";

import { useActionState } from "react";
import type { PillarFields } from "../services/thesis-form";
import { addNoteAction, addThesisAction, recordDecisionAction, recordManualCheckAction, type JournalState } from "./journal-actions";

const INITIAL: JournalState = { status: "idle", message: "" };
const field = "w-full rounded border border-border bg-transparent p-2 text-sm";
const button = "rounded border border-border px-3 py-1.5 text-sm disabled:opacity-60";

function Status({ state }: { state: JournalState }) {
  if (!state.message) return null;
  return (
    <p role="status" className={state.status === "error" ? "text-sm text-red-600" : "text-sm"}>
      {state.message}
    </p>
  );
}

interface Links {
  securityId: string;
  /** Latest published research version, which theses and decisions may cite. */
  publishedVersionId: string | null;
  publishedVersionLabel: string | null;
}

function ResearchLink({ links }: { links: Links }) {
  if (!links.publishedVersionId) return null;
  return (
    <label className="flex items-center gap-2 text-sm">
      <input type="checkbox" name="researchVersionId" value={links.publishedVersionId} defaultChecked />
      Relies on {links.publishedVersionLabel}
    </label>
  );
}

export function ThesisForm({
  links,
  pillars,
  metrics,
  sellConditions,
  conviction = "",
}: {
  links: Links;
  /** The current thesis's pillars as form values, so a new version starts from them. */
  pillars: readonly PillarFields[];
  metrics: readonly { code: string; label: string; measure: string }[];
  sellConditions: string;
  /** The current thesis's conviction ("" when not given), so a new version starts from it. */
  conviction?: string;
}) {
  const [state, action, pending] = useActionState(addThesisAction, INITIAL);
  const select = "rounded border border-border bg-transparent px-2 py-1.5 text-sm";
  return (
    <form action={action} aria-label="New thesis version" className="flex flex-col gap-2">
      <input type="hidden" name="securityId" value={links.securityId} />
      <label className="flex flex-col gap-1 text-sm">
        Thesis
        <textarea name="statement" required rows={3} maxLength={4000} className={field} />
      </label>
      <label className="flex flex-col gap-1 text-sm">
        What would change my mind
        <textarea name="wouldChangeMyMind" required rows={2} maxLength={4000} className={field} />
      </label>
      <label className="flex flex-col gap-1 text-sm">
        When I would sell
        <textarea name="sellConditions" rows={2} maxLength={4000} defaultValue={sellConditions} className={field} />
        <span className="text-xs text-muted">Write these before buying, while you can still judge them calmly.</span>
      </label>
      <label className="flex flex-col gap-1 text-sm">
        Conviction
        <select name="conviction" defaultValue={conviction} className={`${select} w-fit`}>
          <option value="">Not given</option>
          <option value="1">1, low</option>
          <option value="2">2</option>
          <option value="3">3, medium</option>
          <option value="4">4</option>
          <option value="5">5, high</option>
        </select>
        <span className="text-xs text-muted">Raising it without new research, a bear case or a valuation is flagged as a possible bias.</span>
      </label>
      <details className="text-sm" open={pillars.some((p) => p.title)}>
        <summary className="cursor-pointer">Pillars, indicators and kill criteria</summary>
        <p className="mt-1 text-xs text-muted">
          Each pillar is one reason the thesis works. Indicators let Orion watch it: a metric from the stored annual statements or the share price against a threshold
          (ratios as percentages), or a check you record yourself. A failed indicator marks the pillar broken.
        </p>
        {pillars.map((p, pi) => (
          <fieldset key={pi} className="mt-3 flex flex-col gap-2 rounded border border-border p-3">
            <legend className="px-1 text-sm font-medium">Pillar {pi + 1}</legend>
            <label className="flex flex-col gap-1 text-sm">
              Pillar {pi + 1} title
              <input name={`p${pi + 1}_title`} maxLength={200} defaultValue={p.title} className={field} />
            </label>
            <label className="flex flex-col gap-1 text-sm">
              Pillar {pi + 1} kill criteria
              <input name={`p${pi + 1}_kill`} maxLength={2000} defaultValue={p.killCriteria} className={field} />
            </label>
            {p.indicators.map((ind, ii) => {
              const k = `p${pi + 1}i${ii + 1}`;
              const name = `Pillar ${pi + 1} indicator ${ii + 1}`;
              return (
                <div key={k} className="flex flex-wrap items-end gap-2">
                  <input type="hidden" name={`${k}_id`} value={ind.id} />
                  <label className="flex flex-col gap-1 text-sm">
                    {name}
                    <input name={`${k}_label`} maxLength={200} defaultValue={ind.label} className={select} />
                  </label>
                  <label className="flex flex-col gap-1 text-sm">
                    {name} watches
                    <select name={`${k}_kind`} defaultValue={ind.kind} className={select}>
                      <option value="">Nothing</option>
                      <option value="manual">A check I record</option>
                      {metrics.map((m) => (
                        <option key={m.code} value={m.code}>
                          {m.label}
                          {m.measure === "ratio" || m.measure === "percent" ? " (%)" : ""}
                        </option>
                      ))}
                    </select>
                  </label>
                  <label className="flex flex-col gap-1 text-sm">
                    {name} must be
                    <select name={`${k}_cmp`} defaultValue={ind.comparator} className={select}>
                      <option value="at_least">at least</option>
                      <option value="at_most">at most</option>
                    </select>
                  </label>
                  <label className="flex flex-col gap-1 text-sm">
                    {name} threshold
                    <input name={`${k}_threshold`} inputMode="decimal" defaultValue={ind.threshold} className={select} />
                  </label>
                </div>
              );
            })}
          </fieldset>
        ))}
      </details>
      <ResearchLink links={links} />
      <div>
        <button type="submit" disabled={pending} className={button}>
          Save as new thesis version
        </button>
      </div>
      <Status state={state} />
    </form>
  );
}

/** Records whether a manual indicator holds (issue #191). */
export function ManualCheckForm({ thesisId, indicatorKey, label }: { thesisId: string; indicatorKey: string; label: string }) {
  const [state, action, pending] = useActionState(recordManualCheckAction, INITIAL);
  return (
    <form action={action} aria-label={`Check: ${label}`} className="flex flex-wrap items-end gap-2">
      <input type="hidden" name="thesisId" value={thesisId} />
      <input type="hidden" name="indicatorKey" value={indicatorKey} />
      <label className="flex flex-col gap-1 text-xs">
        Holds?
        <select name="status" defaultValue="pass" className="rounded border border-border bg-transparent px-2 py-1 text-sm">
          <option value="pass">Yes</option>
          <option value="fail">No</option>
        </select>
      </label>
      <label className="flex flex-col gap-1 text-xs">
        Note
        <input name="note" maxLength={2000} className="rounded border border-border bg-transparent px-2 py-1 text-sm" />
      </label>
      <button type="submit" disabled={pending} className={button}>
        Record check
      </button>
      <Status state={state} />
    </form>
  );
}

export function DecisionForm({ links, thesisId, today }: { links: Links; thesisId: string | null; today: string }) {
  const [state, action, pending] = useActionState(recordDecisionAction, INITIAL);
  return (
    <form action={action} className="flex flex-col gap-2">
      <input type="hidden" name="securityId" value={links.securityId} />
      {thesisId && <input type="hidden" name="thesisId" value={thesisId} />}
      <div className="flex flex-wrap gap-3">
        <label className="flex flex-col gap-1 text-sm">
          Decision
          <select name="action" defaultValue="watch" className="rounded border border-border bg-transparent px-2 py-1.5">
            <option value="buy">Buy</option>
            <option value="sell">Sell</option>
            <option value="hold">Hold</option>
            <option value="watch">Watch</option>
            <option value="pass">Pass</option>
          </select>
        </label>
        <label className="flex flex-col gap-1 text-sm">
          Decided on
          <input name="decidedOn" type="date" required defaultValue={today} className="rounded border border-border bg-transparent px-2 py-1.5" />
        </label>
      </div>
      <label className="flex flex-col gap-1 text-sm">
        Reasons
        <textarea name="reasons" required rows={3} maxLength={4000} className={field} />
      </label>
      <label className="flex flex-col gap-1 text-sm">
        What did Orion show you that changed or stopped this decision? (optional)
        <textarea name="changedByOrion" rows={2} maxLength={1000} className={field} />
        <span className="text-xs text-muted">Leave empty if Orion did not change your mind. This counts towards the proof-of-value check.</span>
      </label>
      <label className="flex flex-col gap-1 text-sm">
        Buy anyway: why the buy checks do not fit here (optional)
        <textarea name="gateOverrideReason" rows={2} maxLength={1000} className={field} />
        <span className="text-xs text-muted">
          Only for a buy that fails the checks, e.g. an ETF, a small top-up, or a company a DCF cannot value. At least 10 characters; it is kept with the decision and shown on
          the scorecard.
        </span>
      </label>
      <ResearchLink links={links} />
      <div>
        <button type="submit" disabled={pending} className={button}>
          Record decision
        </button>
      </div>
      <p className="text-xs text-muted">Decisions are a permanent record for later review; they cannot be edited or deleted. Orion never places trades.</p>
      <Status state={state} />
    </form>
  );
}

export function NoteForm({ securityId }: { securityId: string }) {
  const [state, action, pending] = useActionState(addNoteAction, INITIAL);
  return (
    <form action={action} className="flex flex-col gap-2">
      <input type="hidden" name="securityId" value={securityId} />
      <label className="flex flex-col gap-1 text-sm">
        Note
        <textarea name="body" required rows={2} maxLength={4000} className={field} />
      </label>
      <div>
        <button type="submit" disabled={pending} className={button}>
          Add note
        </button>
      </div>
      <Status state={state} />
    </form>
  );
}
