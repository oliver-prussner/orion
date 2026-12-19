import { headers } from "next/headers";
import { connection } from "next/server";
import { Suspense } from "react";
import { signedInUser } from "@/core/auth/server";
import { inboxRepository } from "@/core/db/repositories/inbox";
import { databaseConfigured, getDb } from "@/core/db/server";
import { GmailKeyForm } from "@/modules/settings/ui/gmail-key-form";
import { revokeInboxKeyAction } from "@/modules/settings/ui/inbox-actions";

async function GmailContent() {
  await connection();
  if (!databaseConfigured()) return <p className="text-sm text-muted">The database is not connected in this environment.</p>;
  const user = await signedInUser();
  if (!user) return <p className="text-sm text-muted">Please sign in again.</p>;
  const h = await headers();
  const host = h.get("x-forwarded-host") ?? h.get("host") ?? "this-site";
  const proto = h.get("x-forwarded-proto") ?? (host.startsWith("localhost") || host.startsWith("127.") ? "http" : "https");
  const keys = await inboxRepository(getDb(), user.id).activeKeys();
  return (
    <div className="flex flex-col gap-4">
      {keys.length > 0 && (
        <ul className="flex flex-col gap-2 text-sm" aria-label="Active Gmail script keys">
          {keys.map((k) => (
            <li key={k.id} className="flex flex-wrap items-center gap-3">
              <span className="font-medium">{k.label}</span>
              <span className="text-muted">
                created {k.createdAt.toISOString().slice(0, 10)}, {k.lastUsedAt ? `last used ${k.lastUsedAt.toISOString().slice(0, 16).replace("T", " ")} UTC` : "not used yet"}
              </span>
              <form action={revokeInboxKeyAction}>
                <input type="hidden" name="keyId" value={k.id} />
                <button type="submit" className="rounded border border-border px-2 py-1" aria-label={`Revoke key ${k.label}`}>
                  Revoke
                </button>
              </form>
            </li>
          ))}
        </ul>
      )}
      <GmailKeyForm endpoint={`${proto}://${host}/api/inbox/contract-notes`} />
    </div>
  );
}

/**
 * CommSec contract notes from Gmail (issue #30). A script in ollie's Google
 * account sends each new note to Orion; notes then wait on the Portfolio page.
 */
export function GmailSection() {
  return (
    <section aria-labelledby="gmail-heading" className="mx-auto max-w-3xl px-6 pb-10">
      <h2 id="gmail-heading" className="mb-2 text-lg font-semibold">
        Contract notes from Gmail
      </h2>
      <p className="mb-3 max-w-2xl text-sm">
        A small script in your own Google account sends each new CommSec contract note to Orion every hour. Notes wait on the Portfolio page until you import them; nothing is added to an account on its own.
      </p>
      <ol className="mb-3 max-w-2xl list-decimal pl-5 text-sm">
        <li>Create a key below and copy the script.</li>
        <li>Open script.google.com, choose New project, replace the code with the script and save.</li>
        <li>Choose the setUp function, then Run, and allow access when Google asks. It sends existing notes from the last year, then checks every hour.</li>
      </ol>
      <Suspense fallback={<p className="text-sm text-muted">Loading…</p>}>
        <GmailContent />
      </Suspense>
      <p className="mt-3 max-w-2xl text-sm">
        The same script also sends CommSec alert emails (announcements, price, volume and ex-dividend alerts, once you switch email alerts on in CommSec) and emails from
        investor-relations senders you list in its <code>IR_SENDERS</code> line. Orion keeps them as leads to check, never as the record: alerts come from a third party and
        can be late or missing.
      </p>
      <p className="mt-3 text-xs text-muted">Revoking a key stops the script at once. The script only reads Gmail; it remembers which emails it sent in its own storage.</p>
    </section>
  );
}
