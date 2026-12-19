import { createServerClient } from "@supabase/ssr";
import { cookies } from "next/headers";
import { isAllowedEmail, isE2eAuthBypass, readAuthConfig } from "./config";

/**
 * Supabase client for Server Components, Server Actions and Route Handlers,
 * acting as the signed-in user (row-level security applies).
 */
export async function createSupabaseServerClient() {
  const config = readAuthConfig();
  const cookieStore = await cookies();
  return createServerClient(config.supabaseUrl, config.supabaseKey, {
    cookies: {
      getAll() {
        return cookieStore.getAll();
      },
      setAll(cookiesToSet) {
        try {
          for (const { name, value, options } of cookiesToSet) cookieStore.set(name, value, options);
        } catch {
          // Server Components cannot set cookies; the proxy refreshes the session instead.
        }
      },
    },
  });
}

/**
 * The signed-in user's id and email from a verified token, or null. The
 * allow-list is checked here as well as in the proxy (#244), so a route the
 * proxy matcher misses, or a token for an email removed from the list, still
 * gets no user.
 */
export async function currentUser(): Promise<{ id: string; email: string } | null> {
  const config = readAuthConfig();
  const supabase = await createSupabaseServerClient();
  const { data, error } = await supabase.auth.getClaims();
  if (error || !data?.claims) return null;
  const { sub, email } = data.claims;
  if (typeof sub !== "string" || typeof email !== "string") return null;
  if (!isAllowedEmail(config, email)) return null;
  return { id: sub, email };
}

/**
 * The user for pages and server actions. In end-to-end tests (sign-in bypassed,
 * see isE2eAuthBypass) it is the fixed test user named by ORION_E2E_USER_ID.
 */
export async function signedInUser(env: Record<string, string | undefined> = process.env): Promise<{ id: string; email: string } | null> {
  if (isE2eAuthBypass(env)) {
    const id = env.ORION_E2E_USER_ID;
    return id ? { id, email: "e2e@example.com" } : null;
  }
  return currentUser();
}
