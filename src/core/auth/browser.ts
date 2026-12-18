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
