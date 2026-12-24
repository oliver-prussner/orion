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
}: {
  action: (prev: ClassificationFormState, form: FormData) => Promise<ClassificationFormState>;
  label: string;
  button: string;
  children: ReactNode;
  className?: string;
}) {
  const [state, formAction, pending] = useActionState(action, INITIAL);
  return (
    <form action={formAction} aria-label={label} className={className ?? "flex flex-wrap items-end gap-2 text-sm"}>
      {children}
      <button type="submit" disabled={pending} className="rounded border border-border px-2 py-1">
        {button}
      </button>
      {state.message && (
        <span role="status" className={state.status === "error" ? "text-red-600 dark:text-red-400" : "text-muted"}>
          {state.message}
        </span>
      )}
    </form>
  );
}
