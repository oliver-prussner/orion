import { createClient } from "@supabase/supabase-js";
import { isAllowedEmail, type AuthConfig } from "./config";

/** The person and OAuth client behind a verified connector access token (D-031). */
export interface BearerIdentity {
  readonly userId: string;
  readonly email: string;
  readonly clientId: string;
  readonly scopes: readonly string[];
  /** Seconds since the epoch. */
  readonly expiresAt: number | undefined;
}

export type ClaimsReader = (token: string) => Promise<Record<string, unknown> | null>;

/** Verifies a token with Supabase Auth (signature, expiry) and returns its claims. */
export function supabaseClaimsReader(config: AuthConfig): ClaimsReader {
  const supabase = createClient(config.supabaseUrl, config.supabaseKey, {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
  });
  return async (token) => {
    const { data, error } = await supabase.auth.getClaims(token);
    if (error || !data?.claims) return null;
    return data.claims as Record<string, unknown>;
  };
}

/**
 * Accepts only access tokens that Supabase's OAuth server issued to a client
 * (they carry `client_id`), for an allow-listed email. A browser session token
 * is refused, so a stolen cookie cannot be replayed against the connector.
 * When ORION_CONNECTOR_CLIENT_IDS is set, only those OAuth clients are
 * accepted (D-035). Supabase issues identity scopes only (openid, email,
 * profile), not permissions, so what a token can do is limited by the tools
 * themselves: they read, and write drafts that ollie confirms in Orion.
 * Returns null for anything else; the caller answers 401.
 */
export async function verifyBearerToken(token: string | undefined, config: AuthConfig, readClaims: ClaimsReader): Promise<BearerIdentity | null> {
  if (!token) return null;
  const claims = await readClaims(token);
  if (!claims) return null;
  const { sub, email, client_id: clientId, scope, exp } = claims;
  if (typeof sub !== "string" || typeof email !== "string" || typeof clientId !== "string" || clientId.length === 0) return null;
  if (!isAllowedEmail(config, email)) return null;
  if (config.connectorClientIds.size > 0 && !config.connectorClientIds.has(clientId)) return null;
  return {
    userId: sub,
    email,
    clientId,
    scopes: typeof scope === "string" ? scope.split(" ").filter(Boolean) : [],
    expiresAt: typeof exp === "number" ? exp : undefined,
  };
}
