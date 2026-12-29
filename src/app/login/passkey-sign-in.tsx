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
    <div className="mb-6 flex flex-col gap-3 border-b border-border pb-6">
      <button type="button" onClick={signIn} disabled={pending} className="btn-primary w-full">
        {pending ? "Waiting for your passkey…" : "Sign in with passkey"}
      </button>
      <p className="text-sm text-muted">Uses Face ID, your fingerprint or your PIN. First time here? Use the email link, then add a passkey in Settings.</p>
      {message && (
        <p role="status" className="text-[0.9375rem] text-negative">
          {message}
        </p>
      )}
    </div>
  );
}
