import { ResultForm } from "@/lib/ui/result-form";
import { addRelationshipAction } from "./relationship-actions";
import { BASIS_CHOICES, OTHER_KINDS, RELATION_CHOICES } from "./relationship-choices";

const field = "rounded border border-border bg-transparent px-2 py-1.5";

/** Adds a link from this company to another company, theme, person or other entity. */
export function AddRelationshipForm({ securityId, label }: { securityId: string; label: string }) {
  return (
    <ResultForm action={addRelationshipAction} label="Add a link" className="flex flex-col gap-3 text-sm" button="Add link">
      <input type="hidden" name="securityId" value={securityId} />
      <div className="flex flex-wrap items-end gap-3">
        <span className="pb-2">{label}</span>
        <label className="flex flex-col gap-1">
          Link
          <select name="relation" defaultValue="competes" className={field}>
            {RELATION_CHOICES.map((c) => (
              <option key={c.value} value={c.value}>
                {c.label}
              </option>
            ))}
          </select>
        </label>
        <label className="flex flex-col gap-1">
          Other side is a
          <select name="otherKind" defaultValue="security" className={field}>
            {OTHER_KINDS.map((k) => (
              <option key={k.value} value={k.value}>
                {k.label}
              </option>
            ))}
          </select>
        </label>
        <label className="flex flex-col gap-1">
          Code or name
          <input name="other" required maxLength={200} placeholder="ASX:WA1 or Lithium" className={`w-56 ${field}`} />
        </label>
      </div>
      <div className="flex flex-wrap items-end gap-3">
        <label className="flex flex-col gap-1">
          Basis
          <select name="category" defaultValue="company_reported" className={field}>
            {BASIS_CHOICES.map((c) => (
              <option key={c.value} value={c.value}>
                {c.label}
              </option>
            ))}
          </select>
        </label>
        <label className="flex flex-col gap-1">
          Source address
          <input name="sourceUrl" type="url" maxLength={2000} placeholder="https://…" className={`w-72 ${field}`} />
        </label>
        <label className="flex flex-col gap-1">
          Source title
          <input name="sourceTitle" maxLength={300} className={`w-56 ${field}`} />
        </label>
        <label className="flex flex-col gap-1">
          Source kind
          <select name="sourceType" defaultValue="company_announcement" className={field}>
            <option value="annual_report">Annual report</option>
            <option value="company_announcement">Company announcement</option>
            <option value="investor_presentation">Investor presentation</option>
            <option value="regulatory_filing">Regulatory filing</option>
            <option value="news">News</option>
            <option value="website">Website</option>
            <option value="other">Other</option>
          </select>
        </label>
      </div>
      <div className="flex flex-wrap items-end gap-3">
        <label className="flex flex-col gap-1">
          Holds since (optional)
          <input name="validFrom" type="date" className={field} />
        </label>
        <label className="flex grow flex-col gap-1">
          Note (optional)
          <input name="note" maxLength={1000} className={field} />
        </label>
      </div>
    </ResultForm>
  );
}
