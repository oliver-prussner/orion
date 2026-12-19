"use client";

import { useActionState } from "react";
import { addNoteAction, addThesisAction, recordDecisionAction, type JournalState } from "./journal-actions";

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

export function ThesisForm({ links }: { links: Links }) {
  const [state, action, pending] = useActionState(addThesisAction, INITIAL);
  return (
    <form action={action} className="flex flex-col gap-2">
      <input type="hidden" name="securityId" value={links.securityId} />
      <label className="flex flex-col gap-1 text-sm">
        Thesis
        <textarea name="statement" required rows={3} maxLength={4000} className={field} />
      </label>
      <label className="flex flex-col gap-1 text-sm">
        What would change my mind
        <textarea name="wouldChangeMyMind" required rows={2} maxLength={4000} className={field} />
      </label>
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
