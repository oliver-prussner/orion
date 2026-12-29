"use client";

import { codeKeys } from "@/lib/ui/code-keys";
import { useActionState } from "react";
import { createComparisonAction, type FormState } from "./actions";

const INITIAL: FormState = { status: "idle", message: "" };
const FIELD = "min-h-11 w-full rounded-lg border border-border-strong px-3 py-2";

export interface CompanyChoice {
  id: string;
  label: string;
  held: boolean;
}

export function CreateComparisonForm({ choices = [] }: { choices?: CompanyChoice[] }) {
  const [state, action, pending] = useActionState(createComparisonAction, INITIAL);
  const groups = [
    { name: "You hold", items: choices.filter((c) => c.held) },
    { name: "On your watchlists", items: choices.filter((c) => !c.held) },
  ].filter((g) => g.items.length > 0);
  return (
    <form key={state.message} action={action} className="flex max-w-xl flex-col gap-5">
      <label className="flex flex-col gap-1 text-sm">
        Comparison name
        <input name="name" required maxLength={80} defaultValue={state.values?.name} placeholder="e.g. Copper miners" className={FIELD} />
      </label>
      {groups.map((g) => (
        <fieldset key={g.name} className="min-w-0">
          <legend className="mb-2 text-sm">{g.name}</legend>
          <div className="flex flex-wrap gap-2">
            {g.items.map((c) => (
              <label
                key={c.id}
                className="relative flex min-h-11 cursor-pointer items-center rounded-lg border border-border px-3.5 text-[0.9375rem] font-medium text-muted transition-[transform,color,background-color,border-color] duration-(--press) select-none active:scale-[0.97] has-checked:border-foreground has-checked:bg-foreground has-checked:text-background has-focus-visible:outline-2 has-focus-visible:outline-offset-2 has-focus-visible:outline-accent"
              >
                <input type="checkbox" name="pick" value={c.id} className="absolute inset-0 size-full! cursor-pointer opacity-0" />
                {c.label}
              </label>
            ))}
          </div>
        </fieldset>
      ))}
      <label className="flex flex-col gap-1 text-sm">
        Companies
        <input name="companies" {...codeKeys} maxLength={400} defaultValue={state.values?.companies} placeholder="e.g. BHP, RIO, NYSE:FCX" className={FIELD} />
        <span className="text-xs text-muted">Two to ten in all, tapped or typed. A bare code is ASX; put NYSE: or NASDAQ: before a US one. The first company sets the financial years.</span>
      </label>
      <label className="flex flex-col gap-1 text-sm">
        What do you want to find out? (optional)
        <textarea name="purpose" maxLength={500} rows={2} defaultValue={state.values?.purpose} className={FIELD} />
      </label>
      {state.message && (
        <p role="status" className={state.status === "error" ? "text-[0.9375rem] text-negative" : "text-[0.9375rem]"}>
          {state.message}
        </p>
      )}
      <button type="submit" disabled={pending} className="btn-primary w-full md:w-auto md:self-start">
        {pending ? "Creating…" : "Create comparison"}
      </button>
    </form>
  );
}
