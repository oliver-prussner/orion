/**
 * Helpers for the passkey screens that do not load the Supabase client, so the
 * client (about 270 KB) is only downloaded when someone actually uses a passkey.
 */

/** Whether the public Supabase settings reached the browser build. */
export function passkeysConfigured(): boolean {
  return Boolean(process.env.NEXT_PUBLIC_SUPABASE_URL && process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY);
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
