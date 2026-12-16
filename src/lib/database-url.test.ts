import { describe, expect, it } from "vitest";
import { encodeDatabaseUrlPassword } from "./database-url";

const HOST = "@aws-1-eu-central-1.pooler.supabase.com:5432/postgres";

describe("encodeDatabaseUrlPassword", () => {
  it("leaves a valid URL unchanged", () => {
    const url = `postgresql://postgres.ref:Abc123xyz${HOST}`;
    expect(encodeDatabaseUrlPassword(url)).toBe(url);
    expect(encodeDatabaseUrlPassword(`postgresql://u:a%23b${HOST}`)).toBe(`postgresql://u:a%23b${HOST}`);
  });

  it("encodes a password containing characters that break the URL", () => {
    const fixed = encodeDatabaseUrlPassword(`postgresql://postgres.ref:a,b#c&d@e/f?g%${HOST}`);
    expect(fixed).toBe(`postgresql://postgres.ref:a%2Cb%23c%26d%40e%2Ff%3Fg%25${HOST}`);
    const parsed = new URL(fixed);
    expect(decodeURIComponent(parsed.password)).toBe("a,b#c&d@e/f?g%");
    expect(parsed.hostname).toBe("aws-1-eu-central-1.pooler.supabase.com");
  });

  it("trims stray whitespace and ignores strings without a password", () => {
    expect(encodeDatabaseUrlPassword(` postgresql://u:p${HOST}\n`)).toBe(`postgresql://u:p${HOST}`);
    expect(encodeDatabaseUrlPassword("postgresql://localhost/db")).toBe("postgresql://localhost/db");
  });
});
