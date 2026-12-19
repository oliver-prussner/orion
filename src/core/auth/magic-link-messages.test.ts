import { describe, expect, it } from "vitest";
import { linkRequestErrorMessage } from "./magic-link-messages";

describe("linkRequestErrorMessage", () => {
  it("explains the hourly email limit for Supabase's rate-limit error", () => {
    expect(linkRequestErrorMessage({ status: 429, code: "over_email_send_rate_limit", message: "email rate limit exceeded" })).toMatch(/2 sign-in emails an hour/);
  });

  it("treats the short cooldown message as the same limit", () => {
    expect(linkRequestErrorMessage({ message: "For security purposes, you can only request this after 9 seconds." })).toMatch(/2 sign-in emails an hour/);
  });

  it("falls back to a generic message", () => {
    expect(linkRequestErrorMessage({ status: 500, message: "boom" })).toBe("Could not send the link. Try again in a minute.");
    expect(linkRequestErrorMessage(null)).toBe("Could not send the link. Try again in a minute.");
  });
});
