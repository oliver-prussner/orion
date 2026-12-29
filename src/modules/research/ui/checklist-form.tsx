import { ResultForm } from "@/lib/ui/result-form";
import { saveChecklistAction } from "./checklist-actions";

const field = "w-full rounded border border-border bg-transparent p-2 text-sm";

export function ChecklistForm({ items, lessons }: { items: readonly string[]; lessons: readonly { id: string; label: string }[] }) {
  return (
    <ResultForm action={saveChecklistAction} label="Change the research checklist" className="flex flex-col gap-2" button="Save as new checklist version">
      <label className="flex flex-col gap-1 text-sm">
        Checklist, one item per line
        <textarea name="items" rows={Math.max(4, items.length + 2)} defaultValue={items.join("\n")} className={field} />
      </label>
      <label className="flex flex-col gap-1 text-sm">
        What changed and why
        <input name="changeSummary" required maxLength={2000} className={field} />
      </label>
      <label className="flex flex-col gap-1 text-sm">
        Lesson behind the change
        <select name="retrospectiveId" defaultValue="" className="rounded border border-border bg-transparent px-2 py-1.5">
          <option value="">None</option>
          {lessons.map((l) => (
            <option key={l.id} value={l.id}>
              {l.label}
            </option>
          ))}
        </select>
      </label>
    </ResultForm>
  );
}
