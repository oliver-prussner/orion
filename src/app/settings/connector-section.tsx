import { headers } from "next/headers";
import { Suspense } from "react";
import { appOrigin } from "@/core/auth/origin";
import { Fold, List, Row, Section } from "@/lib/ui/kit";

async function ConnectorAddress() {
  const origin = appOrigin(await headers());
  return <code className="mt-1 block rounded bg-surface px-2.5 py-2 text-sm break-all">{`${origin}/api/mcp`}</code>;
}

/**
 * How to add the Orion connector to Claude (D-031). The address is this
 * deployment's own; sign-in happens in Orion when Claude first connects.
 */
export function ConnectorSection() {
  return (
    <div id="claude-connector" className="scroll-mt-4">
      <Section title="Claude connector">
        <List label="What Claude can do">
          <Row title="It can" detail="Read your portfolio, research, valuations, reasons and watchlists, and save drafts for you to review." />
          <Row title="It cannot" detail="It cannot accept drafts, change transactions or trade." />
        </List>
        <div className="mt-2.5">
          <Fold summary="Connect Claude">
            <ol className="flex list-decimal flex-col gap-3 pl-5">
              <li>In Claude, open Settings, then Connectors, and add a custom connector.</li>
              <li>
                Paste this address:
                <Suspense fallback={<code className="mt-1 block text-sm">…/api/mcp</code>}>
                  <ConnectorAddress />
                </Suspense>
              </li>
              <li>Under Advanced settings, paste the client ID of the &ldquo;Claude&rdquo; app from Supabase (Authentication, then OAuth Apps). Leave the secret empty.</li>
              <li>Claude opens Orion: sign in if asked, then press Allow.</li>
            </ol>
          </Fold>
        </div>
        <p className="mt-2 px-1 text-[0.84375rem] text-muted">Each approval is kept in the activity log. To stop access, remove the connector in Claude.</p>
      </Section>
    </div>
  );
}
