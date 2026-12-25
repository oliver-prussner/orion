import { describe, expect, it } from "vitest";
import { setUpOwnCopy } from "./setup-supabase";

// Made-up project, keys and email; no network.
const REF = "abcdefghijklmnopqrst";
const env = { SUPABASE_ACCESS_TOKEN: "sbp_made_up", SUPABASE_PROJECT_REF: REF, SITE_URL: "https://orion-example.vercel.app/", OWNER_EMAIL: "owner@example.com" };

type Call = { method: string; url: string; body: unknown; auth: string | null };

function fakeSupabase(options: { clients?: { client_id: string; client_name: string }[]; userExists?: boolean } = {}) {
  const calls: Call[] = [];
  const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
  const fetchImpl = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    const method = init?.method ?? "GET";
    const headers = new Headers(init?.headers);
    calls.push({ method, url: url.replace(/\?.*$/, ""), body: init?.body ? JSON.parse(String(init.body)) : null, auth: headers.get("Authorization") });
    if (url.startsWith(`https://api.supabase.com/v1/projects/${REF}/config/auth`)) return json(200, {});
    if (url.startsWith(`https://api.supabase.com/v1/projects/${REF}/api-keys`)) return json(200, [{ name: "default", type: "publishable", api_key: "sb_publishable_xxxxxxxxxxxxxxxxxxxx" }, { name: "default", type: "secret", api_key: "sb_secret_xxxxxxxxxxxxxxxxxxxx" }]);
    if (url.startsWith(`https://${REF}.supabase.co/auth/v1/admin/oauth/clients`) && method === "GET") return json(200, { clients: options.clients ?? [], aud: "authenticated" });
    if (url.startsWith(`https://${REF}.supabase.co/auth/v1/admin/oauth/clients`) && method === "POST") return json(201, { client_id: "new-client-id", client_name: "Claude" });
    if (url.startsWith(`https://${REF}.supabase.co/auth/v1/admin/users`) && method === "POST")
      return options.userExists ? json(422, { code: "email_exists", msg: "A user with this email address has already been registered" }) : json(200, { id: "user-id", email: env.OWNER_EMAIL });
    return json(404, { message: `unexpected ${method} ${url}` });
  }) as typeof fetch;
  return { calls, fetchImpl };
}

describe("setUpOwnCopy", () => {
  it("sets up sign-in, creates the Claude app and the owner's account", async () => {
    const { calls, fetchImpl } = fakeSupabase();
    const lines: string[] = [];
    const result = await setUpOwnCopy({ env, fetch: fetchImpl, log: (l) => lines.push(l) });
    expect(result).toEqual({ clientId: "new-client-id" });
    expect(calls.map((c) => `${c.method} ${c.url}`)).toEqual([
      `PATCH https://api.supabase.com/v1/projects/${REF}/config/auth`,
      `GET https://api.supabase.com/v1/projects/${REF}/api-keys`,
      `GET https://${REF}.supabase.co/auth/v1/admin/oauth/clients`,
      `POST https://${REF}.supabase.co/auth/v1/admin/oauth/clients`,
      `POST https://${REF}.supabase.co/auth/v1/admin/users`,
    ]);
    expect(calls[0]!.auth).toBe("Bearer sbp_made_up");
    expect(calls[0]!.body).toEqual({
      disable_signup: true,
      site_url: "https://orion-example.vercel.app",
      uri_allow_list: "https://orion-example.vercel.app/**",
      passkey_enabled: true,
      webauthn_rp_display_name: "Orion",
      webauthn_rp_id: "orion-example.vercel.app",
      webauthn_rp_origins: "https://orion-example.vercel.app",
      oauth_server_enabled: true,
      oauth_server_allow_dynamic_registration: false,
      oauth_server_authorization_path: "/oauth/consent",
    });
    expect(calls[3]!.body).toEqual({ client_name: "Claude", redirect_uris: ["https://claude.ai/api/mcp/auth_callback"], token_endpoint_auth_method: "none" });
    expect(calls[4]!.body).toEqual({ email: "owner@example.com", email_confirm: true });
    expect(lines.join("\n")).toContain("Connector client ID (public, paste it in Claude's connector settings): new-client-id");
    expect(lines.join("\n")).not.toContain("sb_secret");
  });

  it("is safe to run again: keeps the existing app and account", async () => {
    const { calls, fetchImpl } = fakeSupabase({ clients: [{ client_id: "old-client-id", client_name: "Claude" }], userExists: true });
    const lines: string[] = [];
    expect(await setUpOwnCopy({ env, fetch: fetchImpl, log: (l) => lines.push(l) })).toEqual({ clientId: "old-client-id" });
    expect(calls.filter((c) => c.method === "POST" && c.url.endsWith("/oauth/clients"))).toHaveLength(0);
    expect(lines).toContain("The owner's account already exists.");
  });

  it("stops with a plain message when a setting is missing or wrong", async () => {
    const { fetchImpl } = fakeSupabase();
    const run = (overrides: Record<string, string | undefined>) => setUpOwnCopy({ env: { ...env, ...overrides }, fetch: fetchImpl, log: () => {} });
    await expect(run({ SUPABASE_ACCESS_TOKEN: undefined })).rejects.toThrow("SUPABASE_ACCESS_TOKEN is not set");
    await expect(run({ SUPABASE_PROJECT_REF: "not-a-ref" })).rejects.toThrow("20 lower-case letters");
    await expect(run({ SITE_URL: "http://orion-example.vercel.app" })).rejects.toThrow("https://");
    await expect(run({ OWNER_EMAIL: "nobody" })).rejects.toThrow("not an email");
  });
});
