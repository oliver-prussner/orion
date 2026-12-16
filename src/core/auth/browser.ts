import { createBrowserClient } from "@supabase/ssr";

/**
 * Supabase client for the browser, used only for passkeys (the WebAuthn
 * ceremony has to run in the browser). The URL and publishable key are public by
 * design (D-017). Returns null when sign-in is not configured, for example in
 * end-to-end tests, so callers can say so instead of failing.
 *
 * The variables are read by their literal names so Next.js inlines them.
 */
export function createSupabaseBrowserClient() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY;
  if (!url || !key) return null;
  return createBrowserClient(url, key);
}

/** Plain-language message for a failed passkey ceremony. */
export function passkeyErrorMessage(error: { message?: string; code?: string } | null | undefined): string {
  const code = error?.code ?? "";
  if (code === "ERROR_CEREMONY_ABORTED" || /not allowed|cancel|abort/i.test(error?.message ?? "")) {
    return "The passkey prompt was closed. Try again when you're ready.";
  }
  if (code === "webauthn_challenge_expired") return "That took too long. Try again.";
  if (/rp ?id|origin|domain/i.test(error?.message ?? "")) {
    return "Passkeys are not set up for this web address yet. Use the email link instead.";
  }
  return "The passkey did not work. Use the email link instead.";
}
