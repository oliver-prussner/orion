"use client";

import { useActionState } from "react";
import { saveChecklistAction } from "./checklist-actions";
import type { JournalState } from "./journal-actions";

const INITIAL: JournalState = { status: "idle", message: "" };
const field = "w-full rounded border border-border bg-transparent p-2 text-sm";

export function ChecklistForm({ items, lessons }: { items: readonly string[]; lessons: readonly { id: string; label: string }[] }) {
  const [state, action, pending] = useActionState(saveChecklistAction, INITIAL);
  return (
    <form action={action} aria-label="Change the research checklist" className="flex flex-col gap-2">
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
      <div>
        <button type="submit" disabled={pending} className="rounded border border-border px-3 py-1.5 text-sm disabled:opacity-60">
          Save as new checklist version
        </button>
      </div>
      {state.message && (
        <p role="status" className={state.status === "error" ? "text-sm text-negative" : "text-sm"}>
          {state.message}
        </p>
      )}
    </form>
  );
}
