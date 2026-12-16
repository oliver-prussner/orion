import { describe, expect, it } from "vitest";
import { isAuthorisedCronRequest } from "./cron-auth";

const secret = "s".repeat(32);

describe("isAuthorisedCronRequest", () => {
  it("accepts only the exact bearer token", () => {
    expect(isAuthorisedCronRequest(`Bearer ${secret}`, secret)).toBe(true);
    expect(isAuthorisedCronRequest(`Bearer ${secret}x`, secret)).toBe(false);
    expect(isAuthorisedCronRequest(`Bearer ${"t".repeat(32)}`, secret)).toBe(false);
    expect(isAuthorisedCronRequest(null, secret)).toBe(false);
    expect(isAuthorisedCronRequest("", secret)).toBe(false);
  });

  it("refuses to run without a strong secret configured", () => {
    expect(() => isAuthorisedCronRequest("Bearer x", undefined)).toThrow(/CRON_SECRET/);
    expect(() => isAuthorisedCronRequest("Bearer short", "short")).toThrow(/CRON_SECRET/);
  });
});
