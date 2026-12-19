import type { EmailOtpType } from "@supabase/supabase-js";
import { NextResponse, type NextRequest } from "next/server";
import { isAllowedEmail, readAuthConfig, safeNextPath } from "@/core/auth/config";
import { createSupabaseServerClient } from "@/core/auth/server";
import { createDb } from "@/core/db/client";
import { provisionUser } from "@/core/db/repositories/users";

/**
 * Magic-link landing page. Two link shapes reach it:
 * - `?token_hash=...&type=email` from a custom email template, verified here;
 * - `?code=...` from Supabase's default template (the free tier cannot edit
 *   templates without custom SMTP): Supabase verifies the link and redirects
 *   here with a PKCE code, exchanged here for a session. The code only works in
 *   the browser that asked for the link, which holds the PKCE verifier cookie.
 * Allow-listed users get their Orion user row on first sign-in; anyone else is
 * signed straight out.
 */
export async function GET(request: NextRequest) {
  const params = request.nextUrl.searchParams;
  const tokenHash = params.get("token_hash");
  const type = params.get("type") as EmailOtpType | null;
  const code = params.get("code");
  const fail = () => NextResponse.redirect(new URL("/login?error=link", request.url));

  const supabase = await createSupabaseServerClient();
  let user;
  if (tokenHash && type === "email") {
    const { data, error } = await supabase.auth.verifyOtp({ token_hash: tokenHash, type });
    if (error) return fail();
    user = data?.user;
  } else if (code) {
    const { data, error } = await supabase.auth.exchangeCodeForSession(code);
    if (error) {
      console.error("Sign-in link exchange failed:", error.message);
      return fail();
    }
    user = data?.user;
  } else {
    return fail();
  }
  if (!user?.email) return fail();

  if (!isAllowedEmail(readAuthConfig(), user.email)) {
    await supabase.auth.signOut();
    return fail();
  }
  await provisionUser(createDb(), { id: user.id, email: user.email });
  return NextResponse.redirect(new URL(safeNextPath(params.get("next")), request.url));
}
