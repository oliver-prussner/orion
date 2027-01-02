import { Unfolds } from "@/lib/ui/kit";
import { ResultForm } from "@/lib/ui/result-form";
import type { PillarFields } from "../services/thesis-form";
import { addNoteAction, addThesisAction, recordDecisionAction, recordManualCheckAction } from "./journal-actions";

const field = "w-full rounded border border-border bg-transparent p-2 text-sm";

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
  statement,
  wouldChangeMyMind,
  sellConditions,
  conviction = "",
}: {
  links: Links;
  /** The current thesis's pillars as form values, so a new version starts from them. */
  pillars: readonly PillarFields[];
  metrics: Metrics;
  /** The current thesis's words, so changing one does not mean typing them all again. */
  statement: string;
  wouldChangeMyMind: string;
  sellConditions: string;
  /** The current thesis's conviction ("" when not given), so a new version starts from it. */
  conviction?: string;
}) {
  const select = "rounded border border-border bg-transparent px-2 py-1.5 text-sm";
  return (
    <ResultForm action={addThesisAction} label="My reasons for owning it" className="flex flex-col gap-2" button="Save my reasons">
      <input type="hidden" name="securityId" value={links.securityId} />
      <label className="flex flex-col gap-1 text-sm">
        Why own it
        <textarea name="statement" required rows={3} maxLength={4000} defaultValue={statement} className={field} />
      </label>
      <label className="flex flex-col gap-1 text-sm">
        What would change my mind
        <textarea name="wouldChangeMyMind" required rows={2} maxLength={4000} defaultValue={wouldChangeMyMind} className={field} />
      </label>
      <label className="flex flex-col gap-1 text-sm">
        When I would sell
        <textarea name="sellConditions" rows={2} maxLength={4000} defaultValue={sellConditions} className={field} />
        <span className="text-xs text-muted">Write these before buying, while you can still judge them calmly.</span>
      </label>
      <label className="flex flex-col gap-1 text-sm">
        Conviction
        <select key={conviction} name="conviction" defaultValue={conviction} className={`${select} w-fit`}>
          <option value="">Not given</option>
          <option value="1">1, low</option>
          <option value="2">2</option>
          <option value="3">3, medium</option>
          <option value="4">4</option>
          <option value="5">5, high</option>
        </select>
        <span className="text-xs text-muted">Raising it without new research, a case against or a valuation is flagged as a possible bias.</span>
      </label>
      <div className="divide-y divide-border border-y border-border">
        {pillars.map((p, pi) => (
          <Reason key={pi} n={pi + 1} pillar={p} metrics={metrics} />
        ))}
      </div>
      <p className="text-sm text-muted">Orion checks what you ask it to watch, and tells you when a reason stops being true.</p>
      <ResearchLink links={links} />
    </ResultForm>
  );
}

type Metrics = readonly { code: string; label: string; measure: string }[];

/** One reason for owning, folded so three of them take three lines. */
function Reason({ n, pillar: p, metrics }: { n: number; pillar: PillarFields; metrics: Metrics }) {
  const [first, ...more] = p.indicators.map((ind, i) => <Watch key={i} k={`p${n}i${i + 1}`} n={i + 1} indicator={ind} metrics={metrics} />);
  return (
    <details className="group/topic">
      <summary className="flex min-h-11 cursor-pointer items-center gap-3 text-[0.9375rem] font-semibold">
        <span className="min-w-0 flex-1">
          Reason {n}
          {p.title && <span className="font-normal text-muted">: {p.title}</span>}
        </span>
        <Unfolds />
      </summary>
      <fieldset className="flex min-w-0 flex-col gap-3 pb-4">
        <legend className="sr-only">Reason {n}</legend>
        <label className="flex flex-col gap-1 text-sm">
          The reason
          <input name={`p${n}_title`} maxLength={200} defaultValue={p.title} placeholder="e.g. Margins keep growing" className={field} />
        </label>
        <label className="flex flex-col gap-1 text-sm">
          I would give it up if
          <input name={`p${n}_kill`} maxLength={2000} defaultValue={p.killCriteria} placeholder="e.g. Margin falls below 15%" className={field} />
        </label>
        {first}
        {more.length > 0 && (
          <details open={p.indicators.slice(1).some((i) => i.kind)}>
            <summary className="flex min-h-11 cursor-pointer items-center text-sm font-semibold text-accent">Watch a second thing</summary>
            <div className="flex flex-col gap-3">{more}</div>
          </details>
        )}
      </fieldset>
    </details>
  );
}

/** What Orion watches for a reason. The name shows once something is chosen, and the limit only for a figure. */
function Watch({ k, n, indicator: ind, metrics }: { k: string; n: number; indicator: PillarFields["indicators"][number]; metrics: Metrics }) {
  return (
    <fieldset className="group/watch flex min-w-0 flex-col gap-3">
      <legend className="sr-only">Thing to watch {n}</legend>
      <input type="hidden" name={`${k}_id`} value={ind.id} />
      <label className="flex flex-col gap-1 text-sm">
        Orion should watch
        <select key={ind.kind} name={`${k}_kind`} defaultValue={ind.kind} className={field}>
          <option value="">Nothing</option>
          <option value="manual">Something I check myself</option>
          {metrics.map((m) => (
            <option key={m.code} value={m.code}>
              {m.label}
              {m.measure === "ratio" || m.measure === "percent" ? " (%)" : ""}
            </option>
          ))}
        </select>
      </label>
      <label className="flex flex-col gap-1 text-sm group-has-[option[value='']:checked]/watch:hidden">
        Call it
        <input name={`${k}_label`} maxLength={200} defaultValue={ind.label} placeholder="A short name" className={field} />
      </label>
      <div className="grid grid-cols-2 gap-3 group-has-[option[value='']:checked]/watch:hidden group-has-[option[value=manual]:checked]/watch:hidden">
        <label className="flex min-w-0 flex-col gap-1 text-sm">
          It must be
          <select key={ind.comparator} name={`${k}_cmp`} defaultValue={ind.comparator} className={field}>
            <option value="at_least">at least</option>
            <option value="at_most">at most</option>
          </select>
        </label>
        <label className="flex min-w-0 flex-col gap-1 text-sm">
          This figure
          <input name={`${k}_threshold`} inputMode="decimal" defaultValue={ind.threshold} className={field} />
        </label>
      </div>
    </fieldset>
  );
}

/** Records whether a manual indicator holds (issue #191). */
export function ManualCheckForm({ thesisId, indicatorKey, label }: { thesisId: string; indicatorKey: string; label: string }) {
  return (
    <ResultForm action={recordManualCheckAction} label={`Check: ${label}`} className="mt-2 flex flex-wrap items-end gap-2" button="Record check">
      <input type="hidden" name="thesisId" value={thesisId} />
      <input type="hidden" name="indicatorKey" value={indicatorKey} />
      <label className="flex flex-col gap-1 text-sm">
        Still true?
        <select name="status" defaultValue="pass" className="rounded border border-border bg-transparent px-2 py-1 text-sm">
          <option value="pass">Yes</option>
          <option value="fail">No</option>
        </select>
      </label>
      <label className="flex min-w-0 flex-1 flex-col gap-1 text-sm">
        Note
        <input name="note" maxLength={2000} className="w-full rounded border border-border bg-transparent px-2 py-1 text-sm" />
      </label>
    </ResultForm>
  );
}

export function DecisionForm({ links, thesisId, today, action = "watch" }: { links: Links; thesisId: string | null; today: string; action?: "buy" | "sell" | "hold" | "watch" }) {
  return (
    <ResultForm action={recordDecisionAction} className="group flex flex-col gap-3" button="Record decision" after={<p className="text-xs text-muted">Decisions are a permanent record for later review; they cannot be edited or deleted. Orion never places trades.</p>}>
      <input type="hidden" name="securityId" value={links.securityId} />
      {thesisId && <input type="hidden" name="thesisId" value={thesisId} />}
      <div className="fields">
        <label className="flex flex-col gap-1 text-sm">
          Decision
          <select name="action" defaultValue={action} className="rounded border border-border bg-transparent px-2 py-1.5">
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
        <span className="text-xs text-muted">Leave empty if Orion did not change your mind. It counts towards showing whether Orion earns its keep.</span>
      </label>
      {/* Only a buy is checked, so only a buy can go ahead anyway. */}
      <label className="hidden flex-col gap-1 text-sm group-has-[option[value=buy]:checked]:flex">
        Buy anyway: why the buy checks do not fit here (optional)
        <textarea name="gateOverrideReason" rows={2} maxLength={1000} className={field} />
        <span className="text-xs text-muted">
          Only for a buy that fails the checks, e.g. an ETF, a small top-up, or a company that cannot be valued on its cash flow. At least 10 characters. It is kept with
          the decision and shown under How good are Orion&apos;s calls?
        </span>
      </label>
      <ResearchLink links={links} />
    </ResultForm>
  );
}

export function NoteForm({ securityId }: { securityId: string }) {
  return (
    <ResultForm action={addNoteAction} className="flex flex-col gap-2" button="Add note">
      <input type="hidden" name="securityId" value={securityId} />
      <label className="flex flex-col gap-1 text-sm">
        Note
        <textarea name="body" required rows={2} maxLength={4000} className={field} />
      </label>
    </ResultForm>
  );
}
