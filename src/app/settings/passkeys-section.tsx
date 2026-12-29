"use client";

import { useEffect, useState, useTransition } from "react";
import { Empty, List, Row, Section } from "@/lib/ui/kit";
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
    <Section title="Passkeys" id="passkeys-heading">
      {!configured ? (
        <Empty>Passkeys need sign-in to be configured for this copy of Orion.</Empty>
      ) : (
        <div className="flex flex-col gap-2.5">
          {passkeys && passkeys.length > 0 && (
            <List label="Your passkeys">
              {passkeys.map((p) => (
                <Row
                  key={p.id}
                  title={p.name}
                  detail={`Added ${formatDate(p.createdAt)}, last used ${formatDate(p.lastUsedAt)}`}
                  right={
                    <button type="button" onClick={() => remove(p.id)} disabled={pending} aria-label={`Remove ${p.name}`} className="min-h-11 px-1 text-sm font-semibold text-negative disabled:opacity-60">
                      Remove
                    </button>
                  }
                />
              ))}
            </List>
          )}
          {passkeys && passkeys.length === 0 && <Empty>No passkeys yet. Add one to sign in with Face ID, your fingerprint or your PIN instead of an email link.</Empty>}
          <button type="button" onClick={add} disabled={pending} className="min-h-11 self-start rounded border border-border px-4 font-semibold disabled:opacity-60">
            {pending ? "Waiting for your device…" : "Add a passkey"}
          </button>
        </div>
      )}
      {message && (
        <p role="status" className="mt-3 text-[0.9375rem]">
          {message}
        </p>
      )}
    </Section>
  );
}
