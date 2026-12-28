import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { Suspense } from "react";
import { createSupabaseServerClient } from "@/core/auth/server";
import { consentAction } from "./actions";

export const metadata: Metadata = { title: "Connect Claude to Orion" };

const ID = /^[A-Za-z0-9_-]{1,200}$/;

const SCOPE_WORDS: Record<string, string> = {
  openid: "Confirm who you are",
  email: "See your email address",
  profile: "See your basic profile",
};

function Problem({ text }: { text: string }) {
  return (
    <p role="alert" className="text-sm text-negative">
      {text}
    </p>
  );
}

/**
 * Consent page for the Orion connector (D-031). Supabase's OAuth server sends
 * the browser here with an authorization_id; sign-in is required first (the
 * proxy returns here afterwards).
 */
async function Consent({ searchParams }: { searchParams: PageProps<"/oauth/consent">["searchParams"] }) {
  const { authorization_id: authorizationId, error } = await searchParams;
  if (error) return <Problem text="That did not work. Start connecting again from Claude." />;
  if (typeof authorizationId !== "string" || !ID.test(authorizationId)) return <Problem text="This page needs a connection request from Claude." />;

  const supabase = await createSupabaseServerClient();
  const { data, error: detailsError } = await supabase.auth.oauth.getAuthorizationDetails(authorizationId);
  if (detailsError || !data) return <Problem text="This connection request has expired or is not valid. Start again from Claude." />;
  if (!("authorization_id" in data)) redirect(data.redirect_url);

  const scopes = data.scope.split(" ").filter(Boolean);
  return (
    <form action={consentAction} className="flex max-w-lg flex-col gap-4">
      <p>
        <strong>{data.client.name}</strong> wants to use Orion as you.
      </p>
      <ul className="list-disc pl-5 text-sm">
        <li>Read your portfolio, research, valuations, theses, decisions and watchlists.</li>
        <li>Save research and financial-statement drafts for you to review in Orion. It cannot publish research, store figures, change transactions or trade.</li>
        {scopes.map((s) => (
          <li key={s}>{SCOPE_WORDS[s] ?? s}</li>
        ))}
      </ul>
      <p className="text-xs text-muted">It will return you to {data.redirect_uri}</p>
      <input type="hidden" name="authorizationId" value={data.authorization_id} />
      <input type="hidden" name="clientName" value={data.client.name} />
      <div className="flex gap-3">
        <button type="submit" name="decision" value="approve" className="rounded bg-foreground px-3 py-2 text-background">
          Allow
        </button>
        <button type="submit" name="decision" value="deny" className="rounded border border-border px-3 py-2">
          Refuse
        </button>
      </div>
    </form>
  );
}

export default function ConsentPage({ searchParams }: PageProps<"/oauth/consent">) {
  return (
    <div className="px-6 py-8">
      <h1 className="mb-4 text-2xl font-semibold">Connect Claude to Orion</h1>
      <Suspense fallback={<p className="text-sm text-muted">Loading the request…</p>}>
        <Consent searchParams={searchParams} />
      </Suspense>
    </div>
  );
}
