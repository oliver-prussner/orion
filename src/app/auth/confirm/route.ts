import type { EmailOtpType } from "@supabase/supabase-js";
import { NextResponse, type NextRequest } from "next/server";
import { isAllowedEmail, readAuthConfig } from "@/core/auth/config";
import { createSupabaseServerClient } from "@/core/auth/server";
import { createDb } from "@/core/db/client";
import { provisionUser } from "@/core/db/repositories/users";

/**
 * Magic-link landing page. The Supabase email template links here with a
 * token_hash; verifying it sets the session cookie. Allow-listed users get their
 * Orion user row on first sign-in; anyone else is signed straight out.
 */
export async function GET(request: NextRequest) {
  const tokenHash = request.nextUrl.searchParams.get("token_hash");
  const type = request.nextUrl.searchParams.get("type") as EmailOtpType | null;
  const fail = () => NextResponse.redirect(new URL("/login?error=link", request.url));
  if (!tokenHash || type !== "email") return fail();

  const supabase = await createSupabaseServerClient();
  const { data, error } = await supabase.auth.verifyOtp({ token_hash: tokenHash, type });
  const user = data?.user;
  if (error || !user?.email) return fail();

  if (!isAllowedEmail(readAuthConfig(), user.email)) {
    await supabase.auth.signOut();
    return fail();
  }
  await provisionUser(createDb(), { id: user.id, email: user.email });
  return NextResponse.redirect(new URL("/", request.url));
}
