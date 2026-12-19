import { metadataCorsOptionsRequestHandler, protectedResourceHandler } from "mcp-handler";
import { readAuthConfig } from "@/core/auth/config";

/**
 * OAuth protected resource metadata (RFC 9728) for the Orion connector
 * (D-031): tells Claude that Supabase Auth issues its tokens.
 */
export function GET(request: Request) {
  let supabaseUrl: string;
  try {
    supabaseUrl = readAuthConfig().supabaseUrl;
  } catch {
    return new Response("Sign-in is not configured for this deployment.", { status: 503 });
  }
  const issuer = `${supabaseUrl.replace(/\/$/, "")}/auth/v1`;
  return protectedResourceHandler({ authServerUrls: [issuer] })(request);
}

export const OPTIONS = metadataCorsOptionsRequestHandler();
