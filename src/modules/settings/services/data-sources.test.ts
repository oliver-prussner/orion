import { describe, expect, it } from "vitest";
import { plainDate } from "@/core/finance";
import { configurationStatus, freshness, jobName, monthStart, providerName } from "./data-sources";

describe("jobName", () => {
  it("reads as words", () => {
    expect(jobName("sync-prices")).toBe("Sync prices");
  });
});

describe("freshness", () => {
  const today = plainDate("2026-12-16"); // a Wednesday

  it("is empty with no data", () => {
    expect(freshness(null, today)).toBe("empty");
  });

  it("allows weekends and public holidays, then reports behind", () => {
    expect(freshness("2026-12-15", today)).toBe("current");
    expect(freshness("2026-12-11", today)).toBe("current"); // Monday and Tuesday missing
    expect(freshness("2026-12-10", today)).toBe("behind"); // and Friday
    expect(freshness("2026-12-24", plainDate("2026-12-30"))).toBe("current"); // Christmas: only Tuesday missing
  });
});

describe("configurationStatus", () => {
  it("reports presence only, never values, and needs every part of a pair", () => {
    const items = configurationStatus({
      DATABASE_URL: "postgres://user:secret@host/db",
      NEXT_PUBLIC_SUPABASE_URL: "https://x.supabase.co",
      NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: "  ",
      CRON_SECRET: "x".repeat(40),
    });
    expect(JSON.stringify(items)).not.toContain("secret@host");
    expect(JSON.stringify(items)).not.toContain("xxxx");
    expect(Object.fromEntries(items.map((i) => [i.name, i.present]))).toEqual({
      "Database connection": true,
      "Supabase sign-in": false,
      "Sign-in allow-list": false,
      "Site address": false,
      "Scheduler token": true,
      "SEC contact name": false,
    });
  });
});

describe("helpers", () => {
  it("names known providers and keeps unknown ids", () => {
    expect(providerName("rba")).toBe("Reserve Bank of Australia");
    expect(providerName("other")).toBe("other");
  });

  it("finds the start of the month", () => {
    expect(monthStart(plainDate("2026-12-16"))).toBe("2026-12-01");
  });
});
