/**
 * Plain-language messages for email sign-in links.
 *
 * Two facts about Supabase's built-in email sender explain most failed sign-ins:
 * - every new link cancels the links in earlier emails, so only the newest works;
 * - it sends at most 2 emails an hour per project (fixed without custom SMTP),
 *   after which requests fail with `over_email_send_rate_limit` (HTTP 429).
 */

export interface LoginState {
  readonly status: "idle" | "sent" | "error";
  readonly message: string;
}

export const LINK_SENT_MESSAGE =
  "If that email can use Orion, a sign-in link is on its way. Use the newest email only: each new link cancels the earlier ones. Open it in this browser.";

export const LINK_FAILED_MESSAGE =
  "That sign-in link did not work. Each new email cancels the links in earlier ones, so only the newest email works, and it must be opened in the browser where you asked for it. Links also expire after an hour. If you can't find a working email, request one new link and use only that one.";

/** Message for a failed request to send a sign-in link. */
export function linkRequestErrorMessage(error: { status?: number; code?: string; message?: string } | null | undefined): string {
  const rateLimited =
    error?.code === "over_email_send_rate_limit" || error?.status === 429 || /rate limit|only request this after/i.test(error?.message ?? "");
  if (rateLimited) {
    return "Orion can only send 2 sign-in emails an hour, and that limit has been reached. Use the link in your newest email, or try again in an hour. Adding a passkey in Settings after you sign in avoids emails altogether.";
  }
  return "Could not send the link. Try again in a minute.";
}
