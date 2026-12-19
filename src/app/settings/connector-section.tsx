import { headers } from "next/headers";
import { Suspense } from "react";

async function ConnectorAddress() {
  const h = await headers();
  const host = h.get("x-forwarded-host") ?? h.get("host") ?? "this-site";
  const proto = h.get("x-forwarded-proto") ?? (host.startsWith("localhost") ? "http" : "https");
  return <code className="break-all rounded border border-border px-2 py-1 text-sm">{`${proto}://${host}/api/mcp`}</code>;
}

/**
 * How to add the Orion connector to Claude (D-031). The address is this
 * deployment's own; sign-in happens in Orion when Claude first connects.
 */
export function ConnectorSection() {
  return (
    <section aria-labelledby="connector-heading" className="mx-auto max-w-3xl px-6 pb-10">
      <h2 id="connector-heading" className="mb-2 text-lg font-semibold">
        Claude connector
      </h2>
      <p className="mb-3 max-w-2xl text-sm">
        Lets Claude in your own chats read your portfolio, research, valuations, theses and watchlists, and save research drafts for you to review. It cannot publish, change transactions or trade.
      </p>
      <ol className="mb-3 max-w-2xl list-decimal pl-5 text-sm">
        <li>In Claude, open Settings, then Connectors, and add a custom connector.</li>
        <li>
          Paste this address:{" "}
          <Suspense fallback={<code className="text-sm">…/api/mcp</code>}>
            <ConnectorAddress />
          </Suspense>
        </li>
        <li>
          Under Advanced settings, paste the client ID of the &ldquo;Claude&rdquo; app from Supabase (Authentication, then OAuth Apps). Leave the secret empty.
        </li>
        <li>Claude opens Orion: sign in if asked, then choose Allow.</li>
      </ol>
      <p className="text-xs text-muted">Every approval is recorded in the audit log. Remove the connector in Claude to stop access.</p>
    </section>
  );
}
