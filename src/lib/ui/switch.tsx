"use client";

import { useFormStatus } from "react-dom";

function Knob({ on, label }: { on: boolean; label: string }) {
  const { pending } = useFormStatus();
  // Shows where it is going at once; the page then confirms it.
  const shown = pending ? !on : on;
  return (
    <button type="submit" role="switch" aria-checked={shown} aria-label={label} disabled={pending} className="group inline-flex min-h-11 min-w-12 items-center justify-end">
      <span className={`relative block h-7 w-12 rounded-full border transition-colors duration-(--move) ${shown ? "border-foreground bg-foreground" : "border-border-strong bg-surface"}`}>
        <span
          className={`absolute top-[3px] left-[3px] block size-5 rounded-full transition-transform duration-(--move) ease-(--ease-snap) group-active:scale-90 ${shown ? "translate-x-5 bg-background" : "bg-border-strong"}`}
        />
      </span>
    </button>
  );
}

/** An on/off switch that saves as soon as it is pressed. The action gets `id` and `enabled` ("true" or "false"). */
export function Switch({ on, label, id, action }: { on: boolean; label: string; id: string; action: (form: FormData) => Promise<void> }) {
  return (
    <form action={action} className="shrink-0">
      <input type="hidden" name="id" value={id} />
      <input type="hidden" name="enabled" value={on ? "false" : "true"} />
      <Knob on={on} label={label} />
    </form>
  );
}
