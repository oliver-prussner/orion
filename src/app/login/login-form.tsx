"use client";

import { useActionState } from "react";
import { requestMagicLink, type LoginState } from "./actions";

const INITIAL: LoginState = { status: "idle", message: "" };

/** `next` was checked on the server (safeNextPath) and is checked again by the action. */
export function LoginForm({ next }: { next: string }) {
  const [state, action, pending] = useActionState(requestMagicLink, INITIAL);
  return (
    <form action={action} className="flex max-w-sm flex-col gap-3">
      <input type="hidden" name="next" value={next} />
      <label htmlFor="email" className="text-sm font-medium">
        Email
      </label>
      <input
        id="email"
        name="email"
        type="email"
        autoComplete="email webauthn"
        required
        className="rounded border border-border bg-transparent px-3 py-2"
      />
      <button type="submit" disabled={pending} className="rounded bg-foreground px-3 py-2 text-background disabled:opacity-60">
        {pending ? "Sending…" : "Email me a sign-in link"}
      </button>
      {state.message && (
        <p role="status" className={state.status === "error" ? "text-sm text-red-600" : "text-sm"}>
          {state.message}
        </p>
      )}
    </form>
  );
}
