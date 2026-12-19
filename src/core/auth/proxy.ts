import { createServerClient } from "@supabase/ssr";
import { NextResponse, type NextRequest } from "next/server";
import { isAllowedEmail, isE2eAuthBypass, isPublicPath, readAuthConfig, safeNextPath } from "./config";

/**
 * Runs before every request (src/proxy.ts): refreshes the Supabase session cookie
 * and sends anyone without a verified session to /login. Fails closed: if sign-in
 * is not configured, every protected page returns an error rather than opening up.
 */
export async function updateSession(request: NextRequest): Promise<NextResponse> {
  if (isE2eAuthBypass()) return NextResponse.next({ request });

  let config;
  try {
    config = readAuthConfig();
  } catch (error) {
    console.error("Sign-in is not configured:", error);
    if (isPublicPath(request.nextUrl.pathname)) return NextResponse.next({ request });
    return new NextResponse("Sign-in is not configured for this deployment.", { status: 503 });
  }

  let response = NextResponse.next({ request });
  const supabase = createServerClient(config.supabaseUrl, config.supabaseKey, {
    cookies: {
      getAll() {
        return request.cookies.getAll();
      },
      setAll(cookiesToSet, headers) {
        for (const { name, value } of cookiesToSet) request.cookies.set(name, value);
        response = NextResponse.next({ request });
        for (const { name, value, options } of cookiesToSet) response.cookies.set(name, value, options);
        for (const [key, value] of Object.entries(headers ?? {})) response.headers.set(key, value);
      },
    },
  });

  // getClaims verifies the token; never trust getSession() on the server.
  const { data } = await supabase.auth.getClaims();
  // The allow-list is checked on every request, not only when a magic link is
  // sent, so a session from any other sign-in method (passkeys) is held to it too.
  const email = data?.claims?.email;
  const allowed = typeof email === "string" && isAllowedEmail(config, email);
  if (!allowed && !isPublicPath(request.nextUrl.pathname)) {
    const url = request.nextUrl.clone();
    url.pathname = "/login";
    url.search = "";
    // The connector consent page (D-031) is the one page sign-in returns to.
    const next = safeNextPath(request.nextUrl.pathname + request.nextUrl.search);
    if (next !== "/") url.searchParams.set("next", next);
    return NextResponse.redirect(url);
  }
  // Return this exact response so refreshed cookies reach the browser.
  return response;
}
