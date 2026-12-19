import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";
import { isAllowedEmail, readAuthConfig, safeNextPath } from "@/core/auth/config";
import { LINK_SENT_MESSAGE, linkRequestErrorMessage, type LoginState } from "@/core/auth/magic-link-messages";
import { createSupabaseServerClient } from "@/core/auth/server";

const SENT: LoginState = { status: "sent", message: LINK_SENT_MESSAGE };

/**
 * Sends a magic link. A route handler rather than a Server Action on purpose:
 * a Server Action's id changes with every deployment, so a sign-in page left
 * open across a deploy answered with a 404 (seen 2026-12-19). This URL is stable.
 *
 * Only allow-listed emails get a link, and Supabase is told never to create
 * users (sign-ups are also off in the Supabase dashboard). The reply is the
 * same either way, so the page does not reveal who is allowed.
 */
export async function POST(request: NextRequest) {
  const formData = await request.formData().catch(() => null);
  const parsed = z.email().safeParse(String(formData?.get("email") ?? "").trim());
  if (!parsed.success) return NextResponse.json<LoginState>({ status: "error", message: "Enter a valid email address." }, { status: 400 });

  const config = readAuthConfig();
  if (!isAllowedEmail(config, parsed.data)) return NextResponse.json(SENT);

  const origin = request.nextUrl.origin;
  const next = safeNextPath(String(formData?.get("next") ?? ""));
  const redirectTo = next === "/" ? `${origin}/auth/confirm` : `${origin}/auth/confirm?next=${encodeURIComponent(next)}`;
  const supabase = await createSupabaseServerClient();
  const { error } = await supabase.auth.signInWithOtp({
    email: parsed.data,
    options: { shouldCreateUser: false, emailRedirectTo: redirectTo },
  });
  if (error) {
    console.error("Magic link request failed:", error.code ?? error.status, error.message);
    return NextResponse.json<LoginState>({ status: "error", message: linkRequestErrorMessage(error) }, { status: error.status === 429 ? 429 : 502 });
  }
  return NextResponse.json(SENT);
}
