"use client";

import { useActionState, type ReactNode } from "react";
import type { ClassificationFormState } from "./classification-actions";

const INITIAL: ClassificationFormState = { status: "idle", message: "" };

/** A form for one classification action, with its result shown beside the button (issue #240). */
export function ClassificationForm({
  action,
  label,
  button,
  children,
  className,
  primary = false,
}: {
  action: (prev: ClassificationFormState, form: FormData) => Promise<ClassificationFormState>;
  label: string;
  button: string;
  children: ReactNode;
  className?: string;
  /** The one main action of its box, rather than a quiet bordered button. */
  primary?: boolean;
}) {
  const [state, formAction, pending] = useActionState(action, INITIAL);
  return (
    <form action={formAction} aria-label={label} className={className ?? "flex flex-col gap-3 text-sm"}>
      {children}
      <div className="flex flex-wrap items-center gap-3">
        <button type="submit" disabled={pending} className={primary ? "btn-primary" : "min-h-11 rounded border border-border px-4 font-semibold"}>
          {pending ? "Saving…" : button}
        </button>
        {state.message && (
          <span role="status" className={state.status === "error" ? "text-negative" : "text-positive"}>
            {state.message}
          </span>
        )}
      </div>
    </form>
  );
}
