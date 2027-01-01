import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

// Issue #368 part 1: before a second person signs in, every repository that reads or writes a
// user's data must have a two-user test proving one user never sees or changes another's rows.
// The app's database connection bypasses row-level security (CLAUDE.md §4), so this filtering is
// the control that counts. A new user-scoped repository fails this check until it is listed here
// with the integration test (in tests/integration/db) that keeps two users apart.

const REPOSITORIES = join("src", "core", "db", "repositories");
const INTEGRATION = join("tests", "integration", "db");

/** Repository factory taking a userId -> [test file, test name] that proves two users stay apart. */
const ISOLATION_TESTS: Record<string, readonly [string, string]> = {
  aiRunsRepository: ["user-scope.test.ts", "AI run repository functions never return another user's runs or spend"],
  auditLogRepository: ["audit-log.test.ts", "never shows another user's entries"],
  automationsRepository: ["automations.test.ts", "keeps users apart in code and in row-level security"],
  bearCaseDebatesRepository: ["bear-case-debates.test.ts", "keeps users apart in code and in the database"],
  bearCasesRepository: ["bear-cases.test.ts", "keeps users apart in code and in the database"],
  cashFlowReportsRepository: ["cash-flows.test.ts", "keeps each user's reports to themselves"],
  catalystsRepository: ["catalysts.test.ts", "lists events in a date range, soonest first, and only the user's own"],
  comparablesVersionsRepository: ["comparables-versions.test.ts", "keeps versions private"],
  comparisonsRepository: ["user-scope.test.ts", "comparison repository functions never return another user's sets"],
  connectorRepository: ["user-scope.test.ts", "connector consents are written to the consenting user's audit log only"],
  coverageRepository: ["coverage.test.ts", "works tiers out from watchlists and research, lets ollie pin one, and audits pins"],
  credibilityRepository: ["credibility.test.ts", "records promises and outcomes, scores them, and keeps each user's ledger apart"],
  eventsRepository: ["events.test.ts", "shows a user their own typed entries and public events, never another user's"],
  evidenceChecksRepository: ["evidence-checks.test.ts", "does not let another user review a claim"],
  evidenceRepository: ["user-scope.test.ts", "evidence repository functions never return another user's rows"],
  ideasRepository: ["ideas.test.ts", "versions opportunity cards, keeps them permanent and private, and audits each"],
  inboxEmailsRepository: ["inbox-emails.test.ts", "marks emails converted or ignored, oldest pending first, and only the owner's"],
  inboxRepository: ["inbox.test.ts", "keeps a readable note once, and an unreadable one with its problem"],
  investmentPolicyRepository: ["investment-policy.test.ts", "keeps each user's policy apart and rejects bad limits"],
  journalRepository: ["journal.test.ts", "never shows or links one user's journal to another"],
  outcomesRepository: ["outcomes.test.ts", "keeps each user's outcomes to themselves"],
  peerSetsRepository: ["peer-sets.test.ts", "row-level security and the database trigger keep peer sets private and sane"],
  pickRecordsRepository: ["picks.test.ts", "keeps each user's pick records to themselves"],
  portfolioRepository: ["portfolio.test.ts", "keeps users apart in code and in the database"],
  predictionsRepository: ["user-scope.test.ts", "predictions repository functions never return or resolve another user's predictions"],
  proofGateRepository: ["proof-gate.test.ts", "counts decisions, covered companies and rated alerts for one user within the period"],
  pushSubscriptionsRepository: ["push-subscriptions.test.ts", "refuses bad endpoints and never takes over another user's device"],
  relationshipsRepository: ["relationships.test.ts", "keeps each user's entities and links to themselves"],
  researchChecklistRepository: ["research-checklist.test.ts", "never edits a version, and keeps each user's checklist and lessons apart"],
  researchRepository: ["research.test.ts", "never shows one user's research to another"],
  retrospectivesRepository: ["retrospectives.test.ts", "keeps each user's retrospectives and forecasts to themselves"],
  scoreRunsRepository: ["score-runs.test.ts", "is a permanent record and is private to its user"],
  sectorsRepository: ["sectors.test.ts", "refuses unknown sectors and keeps sectors per user"],
  signalOutlooksRepository: ["signal-outlooks.test.ts", "keeps each user's estimates to themselves"],
  signalReviewsRepository: ["signal-reviews.test.ts", "keeps each user's reviews to themselves"],
  statementDraftsRepository: ["statement-drafts.test.ts", "keeps drafts private to their owner"],
  thesisChecksRepository: ["thesis-checks.test.ts", "refuses checks on another user's thesis and changes to past checks"],
  timelineRepository: ["timeline.test.ts", "joins thesis versions, indicator changes, claim verdicts and promises with labels and sources"],
  usersRepository: ["user-scope.test.ts", "users repository functions only read and change the user's own row"],
  linkDraftsRepository: ["link-drafts.test.ts", "never reads or decides another user's drafts"],
  newsChecksRepository: ["news-checks.test.ts", "never reads or decides another user's checks"],
  firstLooksRepository: ["first-looks.test.ts", "never reads another user's looks"],
  researchPipelineRepository: ["research-pipeline.test.ts", "keeps each user's pipeline to themselves"],
  setAsideDraftsRepository: ["set-aside-drafts.test.ts", "never reads or brings back another user's drafts"],
  thesisDraftsRepository: ["thesis-drafts.test.ts", "never reads or decides another user's drafts"],
  scoreDraftsRepository: ["score-drafts.test.ts", "never reads or decides another user's drafts"],
  valuationDraftsRepository: ["user-scope.test.ts", "valuation drafts repository functions never read or decide another user's drafts"],
  valuationsRepository: ["valuations.test.ts", "keeps users apart in code and in the database"],
  watchlistsRepository: ["watchlists.test.ts", "never reads or changes another user's watchlists"],
  weightedClassificationsRepository: ["weighted-classifications.test.ts", "creates a classification, sets targets and a holding's split, audited and private"],
};

/** Factories that take a userId only to audit a write to shared reference data. */
const SHARED_DATA_WRITERS: Record<string, string> = {
  companyStatementsRepository:
    "Writes shared financial statements; the userId is only the audit entry's actor. Any user's import changes every user's figures (#368).",
};

/**
 * Functions without a userId that touch a user-owned table. Each reads across users on purpose and
 * returns no other user's data to a signed-in user: shared reference data, or a server job's work list.
 */
const CROSS_USER_READERS: Record<string, string> = {
  automationSchedulerRepository: "Server-only scheduler job: lists enabled automations to run each one as its owner.",
  corporateActionsRepository: "Shared dividends and splits; reads which securities are traded, not whose.",
  dataQualityRepository: "Shared data checks; reads which securities anyone uses, not whose.",
  dataStatusRepository: "System job status for Settings; no user rows.",
  eventSourceName: "Names the shared source of a provider event.",
  eventOrigin: "Pure wording: names who an event already in hand came from; reads no table.",
  financialStatementsRepository: "Shared statements; reads which securities anyone follows, not whose.",
  jobsRepository: "The job queue (system level).",
  normaliseChecklist: "Pure text clean-up of a checklist; no database reads.",
  pricesRepository: "Shared prices; sync targets are securities anyone follows, not whose.",
  provisionUser: "First sign-in of an allow-listed person: writes their own user row and audit entry.",
  securityMasterRepository: "The shared security master; audit entries name the acting user passed in.",
  sectorFillTargets: "Server job: securities anyone follows with no shared sector yet; no user data.",
  sharedEventsRepository: "Server jobs: stores events from public sources (shared market data).",
  thesisEvaluationTargets: "Server-only daily job: each user's theses with indicators, evaluated as their owner.",
  trackedSecurities: "Server jobs: which listings anyone follows; no user data.",
  userForInboxKey: "Inbox endpoints: finds the key's owner by its hash before any user is known.",
  usersWithPendingEmails: "Server-only conversion job's list of users with emails waiting.",
  usersWithValuations: "Server-only job's list of users who have valuations.",
  allUserIds: "Server-only jobs' list of every user id, each then served as its owner.",
  lastDiscoveryDay: "Server-only discovery job, one run for everyone: the day it last found a company; returns a date only.",
  licenceHolderId: "Which account holds the personal-use licence (D-053); returns an id only.",
  storeSkippedYears: "Server-only daily repair of shared statements from accepted files; audited to the person who accepted each file.",
  writeStatements: "Shared statements writer used by jobs and imports; no user rows.",
};

/** Cross-user work lists that only server jobs or endpoints may call, never a page or action. */
const SERVER_ONLY = [
  "automationSchedulerRepository",
  "usersWithPendingEmails",
  "usersWithValuations",
  "thesisEvaluationTargets",
  "sectorFillTargets",
  "sharedEventsRepository",
  "userForInboxKey",
  "allUserIds",
  "licenceHolderId",
  "lastDiscoveryDay",
];
const SERVER_ONLY_CALLERS = [join("src", "core"), join("src", "app", "api")];

function repositoryFiles(): string[] {
  return readdirSync(REPOSITORIES)
    .filter((f) => f.endsWith(".ts") && !f.endsWith(".test.ts"))
    .map((f) => join(REPOSITORIES, f));
}

/** Every exported function in the repositories, with its parameter list and body. */
function exportedFunctions(): { name: string; params: string; body: string }[] {
  const found: { name: string; params: string; body: string }[] = [];
  for (const file of repositoryFiles()) {
    const parts = readFileSync(file, "utf8").split(/(?=\nexport (?:async )?function \w+)/);
    for (const part of parts) {
      const m = /export (?:async )?function (\w+)(?:<[^>]*>)?\(([^)]*)\)/.exec(part);
      if (m) found.push({ name: m[1]!, params: m[2]!, body: part });
    }
  }
  return found;
}

/** User-owned tables (a user_id column) from the newest migration snapshot, as SQL and Drizzle names. */
function userOwnedTables(): { sql: Set<string>; drizzle: Set<string> } {
  const meta = join("drizzle", "meta");
  const latest = readdirSync(meta)
    .filter((f) => f.endsWith("_snapshot.json"))
    .sort()
    .at(-1)!;
  const snapshot = JSON.parse(readFileSync(join(meta, latest), "utf8")) as {
    tables: Record<string, { name: string; columns: Record<string, unknown> }>;
  };
  const sql = new Set(Object.values(snapshot.tables).filter((t) => "user_id" in t.columns).map((t) => t.name));
  const drizzle = new Set<string>();
  const schemaDir = join("src", "core", "db", "schema");
  for (const f of readdirSync(schemaDir)) {
    for (const m of readFileSync(join(schemaDir, f), "utf8").matchAll(/export const (\w+) = pgTable\(\s*"(\w+)"/g)) {
      if (sql.has(m[2]!)) drizzle.add(m[1]!);
    }
  }
  return { sql, drizzle };
}

/** The users `factory` is called with in `text`, directly or through a local helper in `source`. */
function factoryUsers(source: string, factory: string, text: string): Set<string> {
  const direct = [...text.matchAll(new RegExp(`\\b${factory}\\(\\s*\\w+,\\s*([\\w.]+)`, "g"))].map((m) => m[1]!);
  // A helper's own definition passes its parameter name, which is not a user.
  const params = new Set([...source.matchAll(new RegExp(`\\((\\w+)[^)]*\\)\\s*(?::[^=]+)?=>\\s*${factory}\\(\\s*\\w+,\\s*\\1\\b`, "g"))].map((m) => m[1]!));
  return new Set([...direct.filter((u) => !params.has(u)), ...repositoryHelperUsers(source, factory, text)]);
}

/**
 * Users a test passes to a local helper that wraps the factory, e.g.
 * `const calendar = (user = ALICE) => catalystsRepository(db, user)` then `calendar(BOB)`.
 */
function repositoryHelperUsers(source: string, factory: string, body: string): Set<string> {
  const users = new Set<string>();
  for (const m of source.matchAll(new RegExp(`const (\\w+) = \\((\\w+)[^)]*?(?:=\\s*([\\w.]+))?[^)]*\\)\\s*(?::[^=]+)?=>\\s*${factory}\\(\\s*\\w+,\\s*\\2\\b`, "g"))) {
    const [, helper, , fallback] = m;
    for (const call of body.matchAll(new RegExp(`\\b${helper}\\(([^)]*)\\)`, "g"))) {
      const arg = call[1]!.split(",")[0]!.trim();
      users.add(arg === "" ? (fallback ?? "default") : arg);
    }
  }
  return users;
}

function sourceFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true, recursive: true })
    .filter((e) => e.isFile() && /\.(ts|tsx)$/.test(e.name) && !e.name.endsWith(".test.ts"))
    .map((e) => join(e.parentPath, e.name));
}

describe("user isolation coverage (#368)", () => {
  const functions = exportedFunctions();
  const userScoped = functions.filter((f) => /\buserId: string\b/.test(f.params) && /Repository$/.test(f.name)).map((f) => f.name);

  it("finds the repositories", () => {
    expect(userScoped.length).toBeGreaterThan(30);
  });

  for (const name of userScoped) {
    it(`${name} has a two-user test`, () => {
      if (name in SHARED_DATA_WRITERS) return;
      const entry = ISOLATION_TESTS[name];
      expect(entry, `${name} takes a userId but has no two-user test listed in ISOLATION_TESTS`).toBeDefined();
      const [file, test] = entry!;
      const path = join(INTEGRATION, file);
      expect(existsSync(path), `${path} is missing`).toBe(true);
      const source = readFileSync(path, "utf8");
      const start = source.indexOf(`it(${JSON.stringify(test)}`);
      expect(start, `${file} has no test named "${test}"`).toBeGreaterThanOrEqual(0);
      // The file must call the factory as two different users (a second user reached only through a
      // loader or the audit log does not count), and the listed test must call it itself. Tests may
      // check the second user's view of rows the first user wrote in an earlier test of the file.
      const next = source.indexOf("\n  it(", start + 1);
      const body = source.slice(start, next === -1 ? undefined : next);
      const users = new Set([...factoryUsers(source, name, source)]);
      expect(users.size, `${file} must call ${name} as two different users`).toBeGreaterThanOrEqual(2);
      expect(factoryUsers(source, name, body).size, `"${test}" does not call ${name}`).toBeGreaterThanOrEqual(1);
    });
  }

  it("lists only repositories that exist and take a userId", () => {
    for (const name of [...Object.keys(ISOLATION_TESTS), ...Object.keys(SHARED_DATA_WRITERS)]) expect(userScoped).toContain(name);
  });

  it("names every function that reads a user-owned table across users, with its reason", () => {
    const { sql, drizzle } = userOwnedTables();
    expect(sql.size).toBeGreaterThan(40);
    const crossUser = functions
      .filter((f) => !/\buserId: string\b/.test(f.params))
      .filter(
        (f) =>
          [...drizzle].some((t) => new RegExp(`\\b${t}\\b`).test(f.body)) ||
          [...sql].some((t) => new RegExp(`\\b(from|join|into|update)\\s+${t}\\b`).test(f.body)),
      )
      .map((f) => f.name);
    for (const name of crossUser) expect(CROSS_USER_READERS, `${name} reads user-owned tables without a userId`).toHaveProperty(name);
    for (const name of Object.keys(CROSS_USER_READERS)) expect(functions.map((f) => f.name)).toContain(name);
  });

  it("calls the cross-user work lists only from server jobs and endpoints", () => {
    const callers = sourceFiles("src").filter((f) => !f.startsWith(REPOSITORIES));
    for (const file of callers) {
      const text = readFileSync(file, "utf8");
      for (const name of SERVER_ONLY) {
        if (new RegExp(`\\b${name}\\b`).test(text)) {
          expect(SERVER_ONLY_CALLERS.some((dir) => file.startsWith(dir)), `${file} calls ${name}`).toBe(true);
        }
      }
    }
  });

  it("reaches the database only through src/core/db", () => {
    for (const file of sourceFiles("src").filter((f) => !f.startsWith(join("src", "core", "db")))) {
      expect(readFileSync(file, "utf8"), file).not.toMatch(/\bdb\.(select|insert|update|delete|execute)\(/);
    }
  });
});
