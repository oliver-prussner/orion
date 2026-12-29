import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { Suspense } from "react";
import { createSupabaseServerClient } from "@/core/auth/server";
import { StandAlone } from "@/app/_shell/stand-alone";
import { consentAction } from "./actions";

export const metadata: Metadata = { title: "Connect Claude to Orion" };

const ID = /^[A-Za-z0-9_-]{1,200}$/;

const SCOPE_WORDS: Record<string, string> = {
  openid: "Confirm who you are",
  email: "See your email address",
  profile: "See your basic profile",
};

function Refused({ text }: { text: string }) {
  return (
    <div role="alert">
      <p className="font-semibold">Nothing was connected</p>
      <p className="mt-1 text-[0.9375rem] text-muted">{text}</p>
    </div>
  );
}

function Check({ yes }: { yes: boolean }) {
  return (
    <svg aria-hidden viewBox="0 0 24 24" className={`mt-0.5 size-5 shrink-0 ${yes ? "text-positive" : "text-muted"}`} fill="none" stroke="currentColor" strokeWidth={2.2} strokeLinecap="round" strokeLinejoin="round">
      <path d={yes ? "M5 12.5l4.5 4.5L19 7.5" : "M7 7l10 10M17 7L7 17"} />
    </svg>
  );
}

function Points({ title, yes, items }: { title: string; yes: boolean; items: readonly string[] }) {
  return (
    <div>
      <h2 className="text-[0.9375rem] font-semibold">{title}</h2>
      <ul className="mt-2 flex flex-col gap-2 text-[0.9375rem]">
        {items.map((t) => (
          <li key={t} className="flex gap-2.5">
            <Check yes={yes} />
            {t}
          </li>
        ))}
      </ul>
    </div>
  );
}

/**
 * Consent page for the Orion connector (D-031). Supabase's OAuth server sends
 * the browser here with an authorization_id; sign-in is required first (the
 * proxy returns here afterwards).
 */
async function Consent({ searchParams }: { searchParams: PageProps<"/oauth/consent">["searchParams"] }) {
  const { authorization_id: authorizationId, error } = await searchParams;
  if (error) return <Refused text="That did not work. Start connecting again from Claude." />;
  if (typeof authorizationId !== "string" || !ID.test(authorizationId)) return <Refused text="This page needs a connection request from Claude." />;

  const supabase = await createSupabaseServerClient();
  const { data, error: detailsError } = await supabase.auth.oauth.getAuthorizationDetails(authorizationId);
  if (detailsError || !data) return <Refused text="This connection request has expired or is not valid. Start again from Claude." />;
  if (!("authorization_id" in data)) redirect(data.redirect_url);

  const scopes = data.scope.split(" ").filter(Boolean);
  return (
    <form action={consentAction} className="flex flex-col gap-5">
      <p>
        <strong>{data.client.name}</strong> wants to use Orion as you.
      </p>
      <Points
        title="It can"
        yes
        items={[
          "Read your portfolio, research, valuations, reasons, decisions and watchlists",
          "Save research and company accounts as drafts for you to check",
          ...scopes.map((s) => SCOPE_WORDS[s] ?? s),
        ]}
      />
      <Points title="It can't" yes={false} items={["Trade or move money", "Change your trades", "Accept research or store figures without you"]} />
      <input type="hidden" name="authorizationId" value={data.authorization_id} />
      <input type="hidden" name="clientName" value={data.client.name} />
      <div className="grid grid-cols-2 gap-3">
        <button type="submit" name="decision" value="deny" className="min-h-11 rounded border border-border px-3 font-semibold">
          Refuse
        </button>
        <button type="submit" name="decision" value="approve" className="btn-primary">
          Allow
        </button>
      </div>
      <p className="text-sm break-words text-muted">Next you go back to {data.redirect_uri}. You can disconnect in Claude at any time.</p>
    </form>
  );
}

export default function ConsentPage({ searchParams }: PageProps<"/oauth/consent">) {
  return (
    <StandAlone title="Connect Claude to Orion">
      <Suspense fallback={<p role="status" className="text-[0.9375rem] text-muted">Loading the request…</p>}>
        <Consent searchParams={searchParams} />
      </Suspense>
    </StandAlone>
  );
}
