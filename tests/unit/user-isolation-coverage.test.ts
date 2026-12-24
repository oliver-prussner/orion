import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

// Issue #368, "ready for a second user": the app's database connection owns
// the tables and bypasses row-level security, so each repository's own
// user_id filter is what keeps one user's data from another (CLAUDE.md §4).
// Every repository that takes a user id must have an integration test that
// creates two users and checks that the second cannot see or change the
// first one's rows. A new user-owned repository fails here until it has one.

const REPOSITORIES = join("src", "core", "db", "repositories");
const INTEGRATION = join("tests", "integration", "db");

/** Repositories that take a user id but hold no user-owned rows, with why. */
const NO_USER_ROWS: Record<string, string> = {
  "company-statements": "Writes shared statement tables; the user id only names who imported them in the audit log.",
};

/** Repository files whose factory takes a user id, with the factories' names. */
function userRepositories(): Map<string, string[]> {
  const found = new Map<string, string[]>();
  for (const f of readdirSync(REPOSITORIES).filter((f) => f.endsWith(".ts") && !f.endsWith(".test.ts"))) {
    const factories = [...readFileSync(join(REPOSITORIES, f), "utf8").matchAll(/export function (\w+Repository)\(db: \w+, userId: string\)/g)].map((m) => m[1]!);
    if (factories.length > 0) found.set(f.replace(/\.ts$/, ""), factories);
  }
  return found;
}

const tests = readdirSync(INTEGRATION)
  .filter((f) => f.endsWith(".test.ts"))
  .map((f) => ({ file: f, text: readFileSync(join(INTEGRATION, f), "utf8") }));

/**
 * Tests that set up at least two users and call the repository's factory as
 * two different users, e.g. watchlistsRepository(db, ALICE) and (db, BOB).
 */
function twoUserTests(repository: string, factories: readonly string[]): string[] {
  const importLine = `@/core/db/repositories/${repository}"`;
  return tests
    .filter((t) => t.text.includes(importLine) && (t.text.match(/\bcreateUser\(/g) ?? []).length >= 2)
    .filter((t) =>
      factories.every((factory) => {
        const users = new Set([...t.text.matchAll(new RegExp(`\\b${factory}\\(\\s*\\w+\\s*,\\s*([\\w.]+)`, "g"))].map((m) => m[1]));
        if (users.size >= 2) return true;
        // A helper such as `const repo = (user = ALICE) => eventsRepository(db, user)`, called as repo(BOB).
        for (const h of t.text.matchAll(new RegExp(`const (\\w+) = \\((\\w+) = (\\w+)\\) => ${factory}\\(\\s*\\w+\\s*,\\s*\\2\\s*\\)`, "g"))) {
          const others = [...t.text.matchAll(new RegExp(`\\b${h[1]}\\(\\s*(\\w+)\\s*\\)`, "g"))].map((m) => m[1]).filter((u) => u !== h[3]);
          if (others.length > 0) return true;
        }
        return false;
      }),
    )
    .map((t) => t.file);
}

describe("isolation between users", () => {
  const repositories = userRepositories();

  it("finds the user-owned repositories", () => {
    expect(repositories.size).toBeGreaterThan(30);
  });

  for (const [repository, factories] of repositories) {
    it(`${repository} is tested with two users`, () => {
      if (repository in NO_USER_ROWS) return;
      expect(twoUserTests(repository, factories), `no integration test calls ${factories.join(", ")} as two different users`).not.toEqual([]);
    });
  }

  it("lists only repositories that exist and take a user id", () => {
    for (const name of Object.keys(NO_USER_ROWS)) expect([...repositories.keys()]).toContain(name);
  });
});
