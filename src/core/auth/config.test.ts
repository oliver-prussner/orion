import { describe, expect, it } from "vitest";
import { isAllowedEmail, isE2eAuthBypass, isPublicPath, readAuthConfig } from "./config";

const env = {
  NEXT_PUBLIC_SUPABASE_URL: "https://abcdefgh.supabase.co",
  NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: "sb_publishable_xxxxxxxxxxxxxxxxxxxx",
  ORION_ALLOWED_EMAILS: " Owner@Example.com , second@example.com",
};

describe("auth config", () => {
  it("reads settings and normalises the allow-list", () => {
    const config = readAuthConfig(env);
    expect([...config.allowedEmails]).toEqual(["owner@example.com", "second@example.com"]);
    expect(isAllowedEmail(config, "  OWNER@example.COM ")).toBe(true);
    expect(isAllowedEmail(config, "stranger@example.com")).toBe(false);
  });

  it("fails loudly when settings are missing or wrong", () => {
    expect(() => readAuthConfig({})).toThrow();
    expect(() => readAuthConfig({ ...env, ORION_ALLOWED_EMAILS: "not-an-email" })).toThrow();
    expect(() => readAuthConfig({ ...env, NEXT_PUBLIC_SUPABASE_URL: "supabase" })).toThrow();
  });

  it("allows the test bypass only off Vercel and without a Supabase project", () => {
    expect(isE2eAuthBypass({ ORION_E2E_AUTH_BYPASS: "1" })).toBe(true);
    expect(isE2eAuthBypass({ ORION_E2E_AUTH_BYPASS: "1", VERCEL: "1" })).toBe(false);
    expect(isE2eAuthBypass({ ORION_E2E_AUTH_BYPASS: "1", NEXT_PUBLIC_SUPABASE_URL: env.NEXT_PUBLIC_SUPABASE_URL })).toBe(false);
    expect(isE2eAuthBypass({ ORION_E2E_AUTH_BYPASS: "true" })).toBe(false);
    expect(isE2eAuthBypass({})).toBe(false);
  });

  it("keeps every module page behind sign-in", () => {
    for (const path of ["/", "/portfolio", "/research", "/settings", "/api/other", "/loginx", "/auth"]) {
      expect(isPublicPath(path)).toBe(false);
    }
    for (const path of ["/login", "/auth/confirm", "/api/cron/run-jobs", "/manifest.webmanifest", "/sw.js", "/offline.html"]) {
      expect(isPublicPath(path)).toBe(true);
    }
  });
});
