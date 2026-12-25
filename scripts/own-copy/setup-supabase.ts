/**
 * One-time setup of a person's own copy of Orion (docs/own-copy.md), run by
 * the "Set up my copy" workflow in their own repository. Given their Supabase
 * access token and project ref, it:
 *
 *   1. sets up sign-in: sign-ups off, their site address, passkeys for that
 *      address, and the OAuth server Claude's connector uses (no dynamic
 *      registration);
 *   2. creates the public OAuth app "Claude" if it is missing, and prints its
 *      client ID (public by design) for the connector;
 *   3. creates the owner's account (sign-ups are off), so they can sign in
 *      with an emailed link from the site's sign-in page.
 *
 * Safe to run again: each step checks first. Prints no keys or secrets.
 *
 * Env: SUPABASE_ACCESS_TOKEN (supabase.com, Account, Access tokens),
 * SUPABASE_PROJECT_REF (the 20 letters in the project's address),
 * SITE_URL (e.g. https://orion-dad.vercel.app), OWNER_EMAIL.
 */
import { pathToFileURL } from "node:url";
import { createClient } from "@supabase/supabase-js";

const API = "https://api.supabase.com/v1";
const CLAUDE_REDIRECT = "https://claude.ai/api/mcp/auth_callback";

type Env = Readonly<Record<string, string | undefined>>;
type Deps = { env: Env; fetch: typeof fetch; log: (line: string) => void };

function requiredIn(env: Env, name: string): string {
  const value = env[name]?.trim();
  if (!value) throw new Error(`${name} is not set. Add it as a repository secret (see docs/own-copy.md).`);
  return value;
}

async function management(deps: Deps, path: string, init: RequestInit = {}): Promise<unknown> {
  const response = await deps.fetch(`${API}${path}`, {
    ...init,
    headers: { Authorization: `Bearer ${requiredIn(deps.env, "SUPABASE_ACCESS_TOKEN")}`, "Content-Type": "application/json", ...init.headers },
  });
  const text = await response.text();
  if (!response.ok) throw new Error(`Supabase ${init.method ?? "GET"} ${path.replace(/\?.*$/, "")} answered ${response.status}: ${text.slice(0, 300)}`);
  return text ? JSON.parse(text) : null;
}

/** Runs the three setup steps; throws with a plain message on the first problem. */
export async function setUpOwnCopy(deps: Deps): Promise<{ clientId: string }> {
  const required = (name: string) => requiredIn(deps.env, name);
  const ref = required("SUPABASE_PROJECT_REF");
  if (!/^[a-z]{20}$/.test(ref)) throw new Error("SUPABASE_PROJECT_REF should be the 20 lower-case letters from the project's address.");
  const site = new URL(required("SITE_URL"));
  if (site.protocol !== "https:") throw new Error("SITE_URL must start with https://");
  const origin = site.origin;
  const email = required("OWNER_EMAIL");
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) throw new Error("OWNER_EMAIL is not an email address.");

  // 1. Sign-in settings (Management API, PATCH /v1/projects/{ref}/config/auth).
  await management(deps, `/projects/${ref}/config/auth`, {
    method: "PATCH",
    body: JSON.stringify({
      disable_signup: true,
      site_url: origin,
      uri_allow_list: `${origin}/**`,
      passkey_enabled: true,
      webauthn_rp_display_name: "Orion",
      webauthn_rp_id: site.hostname,
      webauthn_rp_origins: origin,
      oauth_server_enabled: true,
      oauth_server_allow_dynamic_registration: false,
      oauth_server_authorization_path: "/oauth/consent",
    }),
  });
  deps.log("Sign-in settings: sign-ups off, site address, passkeys and the OAuth server are set.");

  // 2. The "Claude" OAuth app, through the Auth admin API with the project's secret key.
  const keys = (await management(deps, `/projects/${ref}/api-keys?reveal=true`)) as { type: string | null; name: string; api_key: string | null }[];
  const secret = keys.find((k) => k.type === "secret" && k.api_key)?.api_key ?? keys.find((k) => k.name === "service_role" && k.api_key)?.api_key;
  if (!secret) throw new Error("The project has no secret API key yet. Create one under Project Settings, API Keys, then run this again.");
  const admin = createClient(`https://${ref}.supabase.co`, secret, { auth: { persistSession: false, autoRefreshToken: false }, global: { fetch: deps.fetch } }).auth.admin;

  const listed = await admin.oauth.listClients();
  if (listed.error) throw new Error(`Listing OAuth apps failed: ${listed.error.message}`);
  let client = listed.data.clients.find((c) => c.client_name === "Claude");
  if (!client) {
    const created = await admin.oauth.createClient({ client_name: "Claude", redirect_uris: [CLAUDE_REDIRECT], token_endpoint_auth_method: "none" });
    if (created.error || !created.data) throw new Error(`Creating the OAuth app failed: ${created.error?.message ?? "no answer"}`);
    client = created.data;
    deps.log("Created the OAuth app \"Claude\".");
  } else {
    deps.log("The OAuth app \"Claude\" already exists.");
  }
  deps.log(`Connector client ID (public, paste it in Claude's connector settings): ${client.client_id}`);

  // 3. The owner's account (sign-ups are off, so it must be created here). They sign in from the site's sign-in page.
  const created = await admin.createUser({ email, email_confirm: true });
  if (created.error) {
    if (/already been registered|already registered|exists/i.test(created.error.message)) deps.log("The owner's account already exists.");
    else throw new Error(`Creating the owner's account failed: ${created.error.message}`);
  } else {
    deps.log(`The owner's account is created. Sign in at ${origin}/login with that email.`);
  }
  return { clientId: client.client_id };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  setUpOwnCopy({ env: process.env, fetch, log: (line) => console.log(line) }).catch((error: unknown) => {
    console.error(`::error::${error instanceof Error ? error.message : String(error)}`);
    process.exit(1);
  });
}
