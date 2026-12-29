"use client";

import { startTransition, useActionState, useEffect, useRef, type FormEvent, type ReactNode } from "react";

export interface FormResult {
  readonly status: "idle" | "ok" | "error";
  readonly message: string;
}

const INITIAL: FormResult = { status: "idle", message: "" };

/**
 * A form that says what happened beside its button. The fields come from the
 * server, so only this wrapper is sent as code. A refused form keeps what was
 * typed; a saved one goes back to its starting values. A select whose starting
 * value can change needs `key={value}`, or the reset brings the old one back.
 */
export function ResultForm({
  action,
  label,
  button,
  children,
  after,
  className,
  primary = false,
}: {
  action: (prev: FormResult, form: FormData) => Promise<FormResult>;
  label?: string;
  button: string;
  children: ReactNode;
  /** Small print under the button. */
  after?: ReactNode;
  className?: string;
  /** The one main action of its box, rather than a quiet bordered button. */
  primary?: boolean;
}) {
  const [state, formAction, pending] = useActionState(action, INITIAL);
  const form = useRef<HTMLFormElement>(null);
  useEffect(() => {
    if (state.status === "ok") form.current?.reset();
  }, [state]);
  // React empties a form whose action it runs itself, even when the save was refused.
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = new FormData(event.currentTarget, (event.nativeEvent as SubmitEvent).submitter);
    startTransition(() => formAction(data));
  }
  return (
    <form ref={form} action={formAction} onSubmit={submit} aria-label={label} className={className ?? "flex flex-col gap-3 text-sm"}>
      {children}
      <div className="flex flex-wrap items-center gap-3">
        <button type="submit" disabled={pending} className={primary ? "btn-primary" : "min-h-11 rounded border border-border px-4 text-sm font-semibold"}>
          {pending ? "Saving…" : button}
        </button>
        {state.message && (
          <span role="status" className={`text-sm ${state.status === "error" ? "text-negative" : "text-positive"}`}>
            {state.message}
          </span>
        )}
      </div>
      {after}
    </form>
  );
}
