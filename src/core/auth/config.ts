import { z } from "zod";

/**
 * Sign-in settings (D-017). The Supabase URL and publishable key are public by
 * design (they reach the browser); access is protected by row-level security and
 * the allow-list, not by hiding them.
 */
const AuthEnv = z.object({
  NEXT_PUBLIC_SUPABASE_URL: z.url({ protocol: /^https?$/, error: "NEXT_PUBLIC_SUPABASE_URL must be the project URL" }),
  NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: z.string().min(20, "NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY is missing"),
  /** Comma-separated emails allowed to sign in. Server only. */
  ORION_ALLOWED_EMAILS: z.string().min(3, "ORION_ALLOWED_EMAILS must list at least one email"),
  /** Comma-separated OAuth client IDs the connector accepts (D-035). Empty: any client registered in Supabase. Server only. */
  ORION_CONNECTOR_CLIENT_IDS: z.string().optional(),
});

export interface AuthConfig {
  readonly supabaseUrl: string;
  readonly supabaseKey: string;
  readonly allowedEmails: ReadonlySet<string>;
  /** OAuth clients the connector accepts; empty means any client Supabase issued a token to. */
  readonly connectorClientIds: ReadonlySet<string>;
}

export function normaliseEmail(email: string): string {
  return email.trim().toLowerCase();
}

export function readAuthConfig(env: Record<string, string | undefined> = process.env): AuthConfig {
  const parsed = AuthEnv.parse(env);
  const allowedEmails = new Set(
    parsed.ORION_ALLOWED_EMAILS.split(",")
      .map(normaliseEmail)
      .filter((e) => e.length > 0),
  );
  for (const email of allowedEmails) z.email().parse(email);
  return {
    supabaseUrl: parsed.NEXT_PUBLIC_SUPABASE_URL,
    supabaseKey: parsed.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY,
    allowedEmails,
    connectorClientIds: new Set(
      (parsed.ORION_CONNECTOR_CLIENT_IDS ?? "")
        .split(",")
        .map((id) => id.trim())
        .filter(Boolean),
    ),
  };
}

export function isAllowedEmail(config: AuthConfig, email: string): boolean {
  return config.allowedEmails.has(normaliseEmail(email));
}

/**
 * End-to-end tests run the app without a Supabase project. They may switch the
 * sign-in check off with ORION_E2E_AUTH_BYPASS=1, but only where it cannot
 * happen by accident in a deployment: never on Vercel and never when a Supabase
 * project is configured.
 */
export function isE2eAuthBypass(env: Record<string, string | undefined> = process.env): boolean {
  return env.ORION_E2E_AUTH_BYPASS === "1" && !env.VERCEL && !env.NEXT_PUBLIC_SUPABASE_URL;
}

/** Paths reachable without signing in. Everything else needs a session. */
export function isPublicPath(pathname: string): boolean {
  return (
    pathname === "/login" ||
    // The auth routes that exist, named exactly (#244): a new route under
    // /auth/ is private until it is listed here.
    pathname === "/auth/confirm" ||
    pathname === "/auth/email-link" ||
    pathname === "/auth/sign-out" ||
    // Protected by its own CRON_SECRET.
    pathname.startsWith("/api/cron/") ||
    pathname === "/manifest.webmanifest" ||
    pathname === "/sw.js" ||
    // Static, holds no data; cached by the service worker for offline use (D-026).
    pathname === "/offline.html" ||
    pathname === "/icon.svg" ||
    // The Orion connector checks its own OAuth bearer token (D-031).
    pathname === "/api/mcp" ||
    // Contract notes from the Gmail script; checks its own inbox key (issue #30).
    pathname === "/api/inbox/contract-notes" ||
    pathname === "/api/inbox/emails" ||
    pathname === "/.well-known/oauth-protected-resource" ||
    pathname.startsWith("/.well-known/oauth-protected-resource/")
  );
}

/** The one page a sign-in may return to: the connector's consent page (D-031). */
const CONSENT_PATH = /^\/oauth\/consent\?authorization_id=[A-Za-z0-9_-]{1,200}$/;

/**
 * Where to go after signing in. Only the connector consent page is accepted, so
 * a crafted link cannot send someone elsewhere after sign-in; anything else is "/".
 */
export function safeNextPath(next: string | null | undefined): string {
  return typeof next === "string" && CONSENT_PATH.test(next) ? next : "/";
}
