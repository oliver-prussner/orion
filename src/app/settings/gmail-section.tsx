import { headers } from "next/headers";
import { connection } from "next/server";
import { Suspense } from "react";
import { appOrigin } from "@/core/auth/origin";
import { inboxRepository } from "@/core/db/repositories/inbox";
import { Empty, Fold, List, Row, Section } from "@/lib/ui/kit";
import { LoadingRows } from "@/lib/ui/states";
import { GmailKeyForm } from "@/modules/settings/ui/gmail-key-form";
import { revokeInboxKeyAction } from "@/modules/settings/ui/inbox-actions";
import { requireUserDb } from "@/core/auth/require-user-db";

async function GmailContent() {
  await connection();
  const ctx = await requireUserDb();
  if (!ctx.ok) return <Empty>{ctx.message}</Empty>;
  const { db, user } = ctx;
  const origin = appOrigin(await headers());
  const keys = await inboxRepository(db, user.id).activeKeys();
  return (
    <div className="flex flex-col gap-2.5">
      {keys.length === 0 ? (
        <Empty>Not connected. Set it up once and your CommSec trades reach Orion on their own.</Empty>
      ) : (
        <List label="Active Gmail script keys">
          {keys.map((k) => (
            <Row
              key={k.id}
              title={k.label}
              detail={k.lastUsedAt ? `Working. Last heard from ${sydney(k.lastUsedAt)}` : `Made ${sydney(k.createdAt)}, not used yet`}
              right={
                <form action={revokeInboxKeyAction}>
                  <input type="hidden" name="keyId" value={k.id} />
                  <button type="submit" className="min-h-11 px-1 text-sm font-semibold text-negative" aria-label={`Turn off ${k.label}`}>
                    Turn off
                  </button>
                </form>
              }
            />
          ))}
        </List>
      )}
      <Fold summary={keys.length === 0 ? "Connect Gmail" : "Connect another Gmail"}>
        <ol className="mb-5 flex list-decimal flex-col gap-3 pl-5">
          <li>Create a key below and copy the script.</li>
          <li>Open script.google.com, choose New project, replace the code with the script and save.</li>
          <li>Choose the setUp function, then Run, and allow access when Google asks. It sends the last year of notes, then checks every hour.</li>
        </ol>
        <GmailKeyForm endpoint={`${origin}/api/inbox/contract-notes`} />
      </Fold>
    </div>
  );
}

const SYDNEY = new Intl.DateTimeFormat("en-AU", { timeZone: "Australia/Sydney", dateStyle: "medium", timeStyle: "short" });
const sydney = (at: Date) => SYDNEY.format(at);

/**
 * CommSec contract notes from Gmail (issue #30). A script in ollie's Google
 * account sends each new note to Orion; notes then wait until they are added.
 */
export function GmailSection() {
  return (
    <Section title="Contract notes from Gmail" id="gmail-heading">
      <Suspense fallback={<LoadingRows heading={false} rows={1} />}>
        <GmailContent />
      </Suspense>
      <div className="mt-2 flex flex-col gap-2 px-1 text-[0.84375rem] text-muted">
        <p>
          A small script in your own Google account sends each new CommSec contract note to Orion every hour. Trades wait for you to add them; nothing is added on its own. The script only reads Gmail, and turning it off here stops it at once.
        </p>
        <p>
          It also sends CommSec alert emails, and emails from the company senders you list in its <code>IR_SENDERS</code> line. Orion treats those as leads to check, because they can be late or missing.
        </p>
      </div>
    </Section>
  );
}
