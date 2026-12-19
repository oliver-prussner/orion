"use server";

import { headers } from "next/headers";
import { z } from "zod";
import { isAllowedEmail, readAuthConfig, safeNextPath } from "@/core/auth/config";
import { createSupabaseServerClient } from "@/core/auth/server";

export interface LoginState {
  readonly status: "idle" | "sent" | "error";
  readonly message: string;
}

const SENT: LoginState = {
  status: "sent",
  message: "If that email can use Orion, a sign-in link is on its way. Check your inbox.",
};

/**
 * Sends a magic link. Only allow-listed emails get one, and Supabase is told
 * never to create users (sign-ups are also off in the Supabase dashboard). The
 * reply is the same either way, so the page does not reveal who is allowed.
 */
export async function requestMagicLink(_previous: LoginState, formData: FormData): Promise<LoginState> {
  const parsed = z.email().safeParse(String(formData.get("email") ?? "").trim());
  if (!parsed.success) return { status: "error", message: "Enter a valid email address." };

  const config = readAuthConfig();
  if (!isAllowedEmail(config, parsed.data)) return SENT;

  const origin = (await headers()).get("origin") ?? "";
  const next = safeNextPath(String(formData.get("next") ?? ""));
  const redirectTo = next === "/" ? `${origin}/auth/confirm` : `${origin}/auth/confirm?next=${encodeURIComponent(next)}`;
  const supabase = await createSupabaseServerClient();
  const { error } = await supabase.auth.signInWithOtp({
    email: parsed.data,
    options: { shouldCreateUser: false, emailRedirectTo: redirectTo },
  });
  if (error) {
    console.error("Magic link request failed:", error.message);
    return { status: "error", message: "Could not send the link. Try again in a minute." };
  }
  return SENT;
}
