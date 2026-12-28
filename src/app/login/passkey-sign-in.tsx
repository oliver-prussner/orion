"use client";

import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { passkeyErrorMessage } from "@/core/auth/passkey-messages";

/**
 * "Sign in with passkey" (#11). Supabase checks the passkey; the allow-list is
 * enforced afterwards on every request (src/core/auth/proxy.ts).
 */
/** `next` was checked on the server (safeNextPath). */
export function PasskeySignIn({ next }: { next: string }) {
  const router = useRouter();
  const [message, setMessage] = useState("");
  const [pending, startTransition] = useTransition();

  function signIn() {
    setMessage("");
    startTransition(async () => {
      // Loaded on click so the Supabase client is not part of every page.
      const { createSupabaseBrowserClient } = await import("@/core/auth/browser");
      const supabase = createSupabaseBrowserClient();
      if (!supabase) {
        setMessage("Passkey sign-in is not configured here. Use the email link.");
        return;
      }
      const { error } = await supabase.auth.signInWithPasskey();
      if (error) {
        setMessage(passkeyErrorMessage(error));
        return;
      }
      router.replace(next);
      router.refresh();
    });
  }

  return (
    <div className="mt-6 flex max-w-sm flex-col gap-2 border-t border-border pt-6">
      <button
        type="button"
        onClick={signIn}
        disabled={pending}
        className="rounded border border-border px-3 py-2 disabled:opacity-60"
      >
        {pending ? "Waiting for your passkey…" : "Sign in with passkey"}
      </button>
      <p className="text-xs text-muted">Add a passkey in Settings after you first sign in with the email link.</p>
      {message && (
        <p role="status" className="text-sm text-negative">
          {message}
        </p>
      )}
    </div>
  );
}
