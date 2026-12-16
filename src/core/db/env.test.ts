import { describe, expect, it } from "vitest";
import { readDatabaseEnv } from "./env";

describe("readDatabaseEnv", () => {
  it("accepts a postgres URL", () => {
    expect(readDatabaseEnv({ DATABASE_URL: "postgresql://u:p@localhost:5432/db" }).DATABASE_URL).toContain("localhost");
  });

  it("fails loudly when missing or malformed", () => {
    expect(() => readDatabaseEnv({})).toThrow(/DATABASE_URL is not set/);
    expect(() => readDatabaseEnv({ DATABASE_URL: "mysql://x" })).toThrow(/postgres:\/\//);
  });
});
