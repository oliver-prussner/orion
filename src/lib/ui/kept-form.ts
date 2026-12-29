"use client";

import { safeAction, type ActionResult } from "./safe-action";
import { startTransition, useActionState, useEffect, useRef, type FormEvent } from "react";

/** useActionState that keeps the screen when the action never comes back (see safeAction). */
export function useSafeAction<S extends ActionResult>(action: (previous: S, data: FormData) => S | Promise<S>, initial: S) {
  return useActionState<S, FormData>(safeAction(action) as (previous: Awaited<S>, data: FormData) => Promise<S>, initial as Awaited<S>);
}

/**
 * useActionState for a form with boxes to type in. React empties a form once its
 * action has run, even when the entry was refused, and puts every select back to
 * its first option. Spread `form` on the <form>: a refused entry keeps what was
 * typed, and a saved one goes back to its starting values. With `clear: false`
 * the boxes are never emptied, for a form whose answer appears beside it.
 */
export function useKeptForm<S extends ActionResult>(
  action: (previous: S, data: FormData) => S | Promise<S>,
  initial: S,
  { clear = true }: { clear?: boolean } = {},
) {
  const [state, run, pending] = useSafeAction(action, initial);
  const ref = useRef<HTMLFormElement>(null);
  useEffect(() => {
    if (clear && state.message && state.status !== "error") ref.current?.reset();
  }, [state, clear]);
  function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = new FormData(event.currentTarget, (event.nativeEvent as SubmitEvent).submitter);
    startTransition(() => run(data));
  }
  return { state, pending, form: { ref, action: run, onSubmit } };
}
