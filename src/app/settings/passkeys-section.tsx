"use client";

import { useEffect, useState, useTransition } from "react";
import { passkeyErrorMessage, passkeysConfigured } from "@/core/auth/passkey-messages";

/** Loaded on demand so the Supabase client is not part of every page. */
async function browserClient() {
  const { createSupabaseBrowserClient } = await import("@/core/auth/browser");
  return createSupabaseBrowserClient();
}

interface Passkey {
  readonly id: string;
  readonly name: string;
  readonly createdAt: string;
  readonly lastUsedAt: string | null;
}

function formatDate(iso: string | null): string {
  if (!iso) return "never";
  const date = new Date(iso);
  return Number.isNaN(date.getTime()) ? "unknown" : date.toLocaleDateString("en-AU", { dateStyle: "medium" });
}

/**
 * Add and remove passkeys for the signed-in user (#11). Supabase stores them and
 * keeps its own auth audit log; nothing here touches Orion's tables.
 */
export function PasskeysSection() {
  const [passkeys, setPasskeys] = useState<readonly Passkey[] | null>(null);
  const [message, setMessage] = useState("");
  const [pending, startTransition] = useTransition();
  const [configured] = useState(passkeysConfigured);

  async function load() {
    const supabase = await browserClient();
    if (!supabase) return;
    const { data, error } = await supabase.auth.passkey.list();
    if (error) {
      setMessage("Could not load your passkeys.");
      return;
    }
    setPasskeys(
      (data ?? []).map((p) => ({
        id: p.id,
        name: p.friendly_name ?? "Passkey",
        createdAt: p.created_at,
        lastUsedAt: p.last_used_at ?? null,
      })),
    );
  }

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- loads once from Supabase on mount.
    if (configured) void load();
  }, [configured]);

  function add() {
    setMessage("");
    startTransition(async () => {
      const supabase = await browserClient();
      if (!supabase) return;
      const { error } = await supabase.auth.registerPasskey();
      if (error) {
        setMessage(passkeyErrorMessage(error));
        return;
      }
      setMessage("Passkey added. You can now sign in with it.");
      await load();
    });
  }

  function remove(id: string) {
    setMessage("");
    startTransition(async () => {
      const supabase = await browserClient();
      if (!supabase) return;
      const { error } = await supabase.auth.passkey.delete({ passkeyId: id });
      if (error) {
        setMessage("Could not remove that passkey.");
        return;
      }
      await load();
    });
  }

  return (
    <section aria-labelledby="passkeys-heading" className="mx-auto max-w-3xl px-6 pb-10">
      <h2 id="passkeys-heading" className="text-lg font-semibold">
        Passkeys
      </h2>
      <p className="mt-1 text-sm text-muted">
        Sign in with your fingerprint, face or device PIN instead of an email link.
      </p>
      {!configured ? (
        <p className="mt-4 text-sm text-muted">Passkeys need sign-in to be configured for this copy of Orion.</p>
      ) : (
        <>
          {passkeys && passkeys.length > 0 && (
            <ul className="mt-4 divide-y divide-border rounded border border-border">
              {passkeys.map((p) => (
                <li key={p.id} className="flex items-center justify-between gap-4 px-3 py-2 text-sm">
                  <span>
                    {p.name}
                    <span className="ml-2 text-muted">
                      added {formatDate(p.createdAt)}, last used {formatDate(p.lastUsedAt)}
                    </span>
                  </span>
                  <button type="button" onClick={() => remove(p.id)} disabled={pending} className="text-red-600 disabled:opacity-60">
                    Remove
                  </button>
                </li>
              ))}
            </ul>
          )}
          {passkeys && passkeys.length === 0 && <p className="mt-4 text-sm text-muted">No passkeys yet.</p>}
          <button
            type="button"
            onClick={add}
            disabled={pending}
            className="mt-4 rounded bg-foreground px-3 py-2 text-sm text-background disabled:opacity-60"
          >
            {pending ? "Waiting for your device…" : "Add a passkey"}
          </button>
        </>
      )}
      {message && (
        <p role="status" className="mt-3 text-sm">
          {message}
        </p>
      )}
    </section>
  );
}
