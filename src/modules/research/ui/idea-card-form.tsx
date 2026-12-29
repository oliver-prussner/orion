import { ResultForm } from "@/lib/ui/result-form";
import { saveIdeaCardAction } from "./idea-actions";

const input = "rounded border border-border bg-transparent px-2 py-1.5 text-sm";

export interface CardFieldValue {
  readonly key: string;
  readonly label: string;
  readonly text: string;
  readonly category: string;
}

/** Writes a new version of the opportunity card; a blank answer means unknown. */
export function IdeaCardForm({
  securityId,
  fields,
  categories,
  firstAvailableOn,
}: {
  securityId: string;
  fields: readonly CardFieldValue[];
  categories: readonly { id: string; label: string }[];
  firstAvailableOn: string;
}) {
  return (
    <ResultForm action={saveIdeaCardAction} label="Write the opportunity card" className="flex flex-col gap-3" button="Save card">
      <input type="hidden" name="securityId" value={securityId} />
      <p className="text-sm text-muted">Leave an answer blank when it is not known. Every answer needs its evidence category.</p>
      {fields.map((f) => (
        <fieldset key={f.key} className="flex flex-col gap-1">
          <legend className="text-sm font-medium">{f.label}</legend>
          <textarea name={`${f.key}.text`} aria-label={f.label} rows={2} maxLength={2000} defaultValue={f.text} className="w-full rounded border border-border bg-transparent p-2 text-sm" />
          <select key={f.category} name={`${f.key}.category`} aria-label={`Evidence category: ${f.label}`} defaultValue={f.category} className={`${input} w-fit`}>
            <option value="">Evidence category</option>
            {categories.map((c) => (
              <option key={c.id} value={c.id}>
                {c.label}
              </option>
            ))}
          </select>
        </fieldset>
      ))}
      <label className="flex flex-col gap-1 text-sm">
        Date the information first became available
        <input type="date" name="firstAvailableOn" defaultValue={firstAvailableOn} className={`${input} w-fit`} />
      </label>
    </ResultForm>
  );
}
