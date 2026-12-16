import { describe, expect, it } from "vitest";
import { passkeyErrorMessage } from "./passkey-messages";

describe("passkeyErrorMessage", () => {
  it("explains a closed prompt, an expired challenge and a wrong domain", () => {
    expect(passkeyErrorMessage({ code: "ERROR_CEREMONY_ABORTED" })).toMatch(/closed/);
    expect(passkeyErrorMessage({ message: "The operation either timed out or was not allowed." })).toMatch(/closed/);
    expect(passkeyErrorMessage({ code: "webauthn_challenge_expired" })).toMatch(/too long/);
    expect(passkeyErrorMessage({ message: "The RP ID is invalid for this domain" })).toMatch(/web address/);
  });

  it("falls back to the email link for anything else", () => {
    expect(passkeyErrorMessage(null)).toMatch(/email link/);
    expect(passkeyErrorMessage({ message: "boom" })).toMatch(/email link/);
  });
});
