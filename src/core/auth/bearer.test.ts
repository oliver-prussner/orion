import { describe, expect, it } from "vitest";
import { verifyBearerToken, type ClaimsReader } from "./bearer";
import { readAuthConfig } from "./config";

const config = readAuthConfig({
  NEXT_PUBLIC_SUPABASE_URL: "https://example.supabase.co",
  NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: "sb_publishable_xxxxxxxxxxxxxxxxxxxx",
  ORION_ALLOWED_EMAILS: "owner@example.com",
});

const reader =
  (claims: Record<string, unknown> | null): ClaimsReader =>
  async () =>
    claims;

const oauthClaims = { sub: "11111111-1111-4111-8111-111111111111", email: "Owner@Example.com", client_id: "claude", scope: "openid email", exp: 2_000_000_000 };

describe("verifyBearerToken", () => {
  it("accepts an OAuth token for an allow-listed email", async () => {
    expect(await verifyBearerToken("t", config, reader(oauthClaims))).toEqual({
      userId: oauthClaims.sub,
      email: "Owner@Example.com",
      clientId: "claude",
      scopes: ["openid", "email"],
      expiresAt: 2_000_000_000,
    });
  });

  it("refuses a missing token or one Supabase does not verify", async () => {
    expect(await verifyBearerToken(undefined, config, reader(oauthClaims))).toBeNull();
    expect(await verifyBearerToken("t", config, reader(null))).toBeNull();
  });

  it("refuses a browser session token (no client_id)", async () => {
    const session: Record<string, unknown> = { ...oauthClaims };
    delete session.client_id;
    expect(await verifyBearerToken("t", config, reader(session))).toBeNull();
  });

  it("refuses an email that is not on the allow-list", async () => {
    expect(await verifyBearerToken("t", config, reader({ ...oauthClaims, email: "someone@example.com" }))).toBeNull();
  });

  it("accepts only the listed OAuth clients when ORION_CONNECTOR_CLIENT_IDS is set", async () => {
    const listed = readAuthConfig({
      NEXT_PUBLIC_SUPABASE_URL: "https://example.supabase.co",
      NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: "sb_publishable_xxxxxxxxxxxxxxxxxxxx",
      ORION_ALLOWED_EMAILS: "owner@example.com",
      ORION_CONNECTOR_CLIENT_IDS: " claude , other ",
    });
    expect(await verifyBearerToken("t", listed, reader(oauthClaims))).not.toBeNull();
    expect(await verifyBearerToken("t", listed, reader({ ...oauthClaims, client_id: "stranger" }))).toBeNull();
    expect(config.connectorClientIds.size).toBe(0);
  });
});
