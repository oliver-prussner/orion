"use client";

import { useState, type FormEvent } from "react";
import type { LoginState } from "@/core/auth/magic-link-messages";

const INITIAL: LoginState = { status: "idle", message: "" };
const UNREADABLE: LoginState = { status: "error", message: "Could not send the link. Reload the page and try again." };

/** Posts to /auth/email-link. `next` was checked on the server (safeNextPath) and is checked again there. */
export function LoginForm({ next }: { next: string }) {
  const [state, setState] = useState<LoginState>(INITIAL);
  const [pending, setPending] = useState(false);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setPending(true);
    try {
      const response = await fetch("/auth/email-link", { method: "POST", body: new FormData(event.currentTarget) });
      const body = (await response.json().catch(() => null)) as LoginState | null;
      setState(body && typeof body.message === "string" ? body : UNREADABLE);
    } catch {
      setState(UNREADABLE);
    } finally {
      setPending(false);
    }
  }

  return (
    <form onSubmit={submit} className="flex max-w-sm flex-col gap-3">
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
        <p role="status" className={state.status === "error" ? "text-sm text-negative" : "text-sm"}>
          {state.message}
        </p>
      )}
    </form>
  );
}
