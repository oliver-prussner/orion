import { createMcpHandler, getPublicOrigin, withMcpAuth } from "mcp-handler";
import { supabaseClaimsReader, verifyBearerToken } from "@/core/auth/bearer";
import { readAuthConfig } from "@/core/auth/config";
import { CONNECTOR_INSTRUCTIONS, CONNECTOR_NAME, CONNECTOR_VERSION, registerOrionTools } from "@/core/ai/tools";
import { findUser } from "@/core/db/repositories/users";
import { databaseConfigured, getDb } from "@/core/db/server";

/**
 * The Orion connector (D-031, issue #186): a remote MCP server that ollie adds
 * to Claude as a custom connector. Sign-in is Supabase Auth's OAuth 2.1 server;
 * every call carries a bearer token checked here, and every tool runs as that
 * user. Tools read and save drafts only.
 */

const RESOURCE_METADATA_PATH = "/.well-known/oauth-protected-resource/api/mcp";

const mcp = createMcpHandler(
  (server) => {
    registerOrionTools(server, (extra) => {
      const userId = extra?.userId;
      const origin = extra?.origin;
      if (typeof userId !== "string" || typeof origin !== "string") return null;
      return { db: getDb(), userId, origin, now: new Date() };
    });
  },
  { serverInfo: { name: CONNECTOR_NAME, version: CONNECTOR_VERSION }, instructions: CONNECTOR_INSTRUCTIONS },
);

async function verifyToken(request: Request, token?: string) {
  if (!databaseConfigured()) return undefined;
  let config;
  try {
    config = readAuthConfig();
  } catch {
    return undefined;
  }
  const identity = await verifyBearerToken(token, config, supabaseClaimsReader(config));
  if (!identity) return undefined;
  // Only people who have signed in to Orion itself have a user row.
  if (!(await findUser(getDb(), identity.userId))) return undefined;
  return {
    token: token!,
    clientId: identity.clientId,
    scopes: [...identity.scopes],
    expiresAt: identity.expiresAt,
    extra: { userId: identity.userId, origin: getPublicOrigin(request) },
  };
}

const handler = withMcpAuth(mcp, verifyToken, { required: true, resourceMetadataPath: RESOURCE_METADATA_PATH });

export { handler as GET, handler as POST, handler as DELETE };
