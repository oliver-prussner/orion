import { beforeAll, describe, expect, it } from "vitest";
import type { PGlite } from "@electric-sql/pglite";
import { auditLogRepository } from "@/core/db/repositories/audit-log";
import { aiRunsRepository } from "@/core/db/repositories/ai-runs";
import { comparisonsRepository } from "@/core/db/repositories/comparisons";
import { connectorRepository } from "@/core/db/repositories/connector";
import { automationsRepository } from "@/core/db/repositories/automations";
import { bearCasesRepository } from "@/core/db/repositories/bear-cases";
import { evidenceRepository } from "@/core/db/repositories/evidence";
import { journalRepository } from "@/core/db/repositories/journal";
import { portfolioRepository } from "@/core/db/repositories/portfolio";
import { predictionsRepository } from "@/core/db/repositories/predictions";
import { valuationDraftsRepository } from "@/core/db/repositories/valuation-drafts";
import { valuationsRepository } from "@/core/db/repositories/valuations";
import { plainDate } from "@/core/finance";
import { exampleValuationInputs } from "@/core/valuation/example-inputs";
import { usersRepository } from "@/core/db/repositories/users";
import { watchlistsRepository } from "@/core/db/repositories/watchlists";
import { researchRepository } from "@/core/db/repositories/research";
import { securityMasterRepository } from "@/core/db/repositories/securities";
import { exampleBearCaseFile } from "@/core/research/fixtures/example-bear-case";
import { exampleResearchFile } from "@/core/research/fixtures/example-report";
import { researchParts } from "@/core/research/report-file";
import { createTestDatabase, createUser } from "./test-database";

// Issue #12: user scope is enforced in every user-owned repository function and
// in the database. New user-owned repositories add a case here.

const ALICE = "00000000-0000-4000-8000-00000000000a";
const BOB = "00000000-0000-4000-8000-00000000000b";
let client: PGlite;
let db: Awaited<ReturnType<typeof createTestDatabase>>["db"];

beforeAll(async () => {
  ({ client, db } = await createTestDatabase());
  await createUser(client, ALICE, "alice@example.com");
  await createUser(client, BOB, "bob@example.com");
});

describe("user scope", () => {
  it("every table with a user_id column has row-level security and own-row policies", async () => {
    const tables = await client.query<{ table_name: string; rls: boolean; policies: number }>(`
      select c.table_name, cls.relrowsecurity as rls,
        (select count(*)::int from pg_policies p where p.schemaname = 'public' and p.tablename = c.table_name
           and (p.qual like '%auth.uid()%' or p.with_check like '%auth.uid()%')) as policies
      from information_schema.columns c
      join pg_class cls on cls.relname = c.table_name
      join pg_namespace n on n.oid = cls.relnamespace and n.nspname = 'public'
      where c.table_schema = 'public' and c.column_name = 'user_id'
      order by c.table_name`);
    expect(tables.rows.length).toBeGreaterThanOrEqual(5);
    for (const t of tables.rows) {
      expect(t.rls, t.table_name).toBe(true);
      expect(t.policies, t.table_name).toBeGreaterThan(0);
    }
  });

  it("evidence repository functions never return another user's rows", async () => {
    const alice = evidenceRepository(db, ALICE);
    const bob = evidenceRepository(db, BOB);
    const source = await alice.insertSource({
      type: "news",
      title: "t",
      publisher: "p",
      url: "https://example.com/x",
      retrievedAt: new Date(),
      contentSha256: "a".repeat(64),
    });
    await alice.insertClaim({ text: "Assume 5% growth.", category: "orion_assumption", securityId: null });
    expect(await bob.getSource(source.id)).toBeNull();
    expect(await bob.findSourceByHash("a".repeat(64))).toBeNull();
    expect(await alice.findSourceByHash("a".repeat(64))).not.toBeNull();
  });

  it("AI run repository functions never return another user's runs or spend", async () => {
    const alice = aiRunsRepository(db, ALICE);
    const bob = aiRunsRepository(db, BOB);
    const now = new Date();
    const run = await alice.record({
      origin: "api",
      model: "claude-opus-5-5",
      promptId: "test.x",
      promptVersion: 1,
      status: "succeeded",
      costUsd: "0.5",
      startedAt: now,
      finishedAt: now,
    });
    expect(await bob.get(run.id)).toBeNull();
    expect(await bob.spendSince(new Date(0))).toBe("0");
    expect(await alice.spendSince(new Date(0))).toBe("0.5");
  });

  it("portfolio repository functions never return another user's accounts or transactions", async () => {
    const alice = portfolioRepository(db, ALICE);
    const bob = portfolioRepository(db, BOB);
    const account = await alice.createAccount({ name: "Scope test", baseCurrency: "AUD" });
    const t = await alice.addTransaction({ accountId: account.id, type: "deposit", tradeDate: "2026-12-01", amount: "100", currency: "AUD" });
    expect(await bob.getAccount(account.id)).toBeNull();
    expect(await bob.listAccounts()).toEqual([]);
    expect(await bob.listTransactions(account.id)).toEqual([]);
    expect(await bob.deleteTransaction(t.id)).toBe(false);
    expect(await alice.listTransactions(account.id)).toHaveLength(1);
    expect((await bob.listTransactionsByAccount()).size).toBe(0);
    expect((await alice.listTransactionsByAccount()).get(account.id)).toEqual(await alice.listTransactions(account.id));
    const security = await securityMasterRepository(db).ensure({ exchangeCode: "ASX", ticker: "BYS", name: "x", type: "stock", currency: "AUD" }, ALICE, "test");
    await alice.addTransaction({ accountId: account.id, type: "buy", tradeDate: "2026-12-02", securityId: security.id, quantity: "1", price: "10", amount: "10", currency: "AUD" });
    expect(await alice.buysOfSecurity(security.id)).toHaveLength(1);
    expect(await bob.buysOfSecurity(security.id)).toEqual([]);
  });

  it("users repository functions only read and change the user's own row", async () => {
    await usersRepository(db, BOB).updatePreferences({ displayName: "Bob", reportingCurrency: "USD", timeZone: "UTC" });
    const alice = await usersRepository(db, ALICE).get();
    expect(alice).toMatchObject({ email: "alice@example.com", displayName: null, reportingCurrency: "AUD" });
    expect(await usersRepository(db, BOB).get()).toMatchObject({ email: "bob@example.com", displayName: "Bob" });
    const aliceAudit = await auditLogRepository(db, ALICE).page({ page: 1, pageSize: 200 });
    expect(aliceAudit.entries.every((e) => e.userId === ALICE)).toBe(true);
    expect(aliceAudit.entries.some((e) => e.context === "settings: preferences")).toBe(false);
  });

  it("watchlist repository functions never return another user's watchlists or items", async () => {
    const alice = watchlistsRepository(db, ALICE);
    const bob = watchlistsRepository(db, BOB);
    const list = await alice.createWatchlist({ name: "Scope test" });
    expect(await bob.getWatchlist(list.id)).toBeNull();
    expect(await bob.listWatchlists()).toEqual([]);
    expect(await bob.listItems(list.id)).toEqual([]);
    expect(await bob.listAllItems()).toEqual([]);
    expect(await alice.listAllItems()).toEqual(await alice.listItems(list.id));
    expect(await bob.deleteWatchlist(list.id)).toBe(false);
    expect(await alice.listWatchlists()).toHaveLength(1);
  });

  it("research repository functions never return another user's research", async () => {
    const alice = researchRepository(db, ALICE);
    const bob = researchRepository(db, BOB);
    const file = exampleResearchFile();
    const security = await securityMasterRepository(db).ensure({ exchangeCode: "ASX", ticker: "EGX", name: "x", type: "stock", currency: "AUD" }, ALICE, "test");
    const version = await alice.importVersion({
      securityId: security.id,
      fileSha256: "b".repeat(64),
      aiRunId: null,
      formatVersion: 1,
      templateVersion: 1,
      asOf: file.asOf,
      summary: file.summary,
      assessment: {},
      producedBy: "test",
      sources: file.sources,
      parts: researchParts(file),
    });
    expect(await bob.getVersion(version.id)).toBeNull();
    expect(await bob.listReports()).toEqual([]);
    expect(await bob.findVersionByFileHash("b".repeat(64))).toBeNull();
    expect(await bob.deleteDraft(version.id)).toBe(false);
    expect((await bob.statusBySecurity([security.id], "2026-12-16")).get(security.id)).toEqual({ status: "none" });
    expect((await alice.statusBySecurity([security.id], "2026-12-16")).get(security.id)).toMatchObject({ status: "draft" });
  });

  it("comparison repository functions never return another user's sets", async () => {
    const ex = await client.query<{ id: string }>("select id from exchanges where code = 'ASX'");
    const ids: string[] = [];
    for (const t of ["SCA", "SCB"]) {
      const r = await client.query<{ id: string }>(
        `insert into securities (exchange_id, ticker, name, type, currency) values ($1, $2, 'Scope Co', 'stock', 'AUD') returning id`,
        [ex.rows[0]!.id, t],
      );
      ids.push(r.rows[0]!.id);
    }
    const alice = comparisonsRepository(db, ALICE);
    const bob = comparisonsRepository(db, BOB);
    const set = await alice.createSet({ name: "Scope test", securityIds: ids });
    expect(await bob.getSet(set.id)).toBeNull();
    expect(await bob.listSets()).toEqual([]);
    expect(await bob.updateSet(set.id, { name: "x" })).toBeNull();
    expect(await bob.replaceMembers(set.id, [ids[1]!, ids[0]!])).toBe(false);
    expect(await bob.deleteSet(set.id)).toBe(false);
    expect((await alice.getSet(set.id))!.members.map((m) => m.security.id)).toEqual(ids);
  });

  it("bear case repository functions never return or change another user's bear cases", async () => {
    const security = await securityMasterRepository(db).ensure({ exchangeCode: "ASX", ticker: "EGX", name: "x", type: "stock", currency: "AUD" }, ALICE, "test");
    const file = exampleBearCaseFile();
    const alice = bearCasesRepository(db, ALICE);
    const bob = bearCasesRepository(db, BOB);
    const row = await alice.importBearCase({
      securityId: security.id,
      fileSha256: "b".repeat(64),
      aiRunId: null,
      formatVersion: 1,
      templateVersion: 1,
      asOf: file.asOf,
      summary: file.summary,
      producedBy: "test",
      verdict: file.verdict,
      whyTheMarketMightBeRight: file.whyTheMarketMightBeRight,
      sources: file.sources,
      arguments: file.arguments,
    });
    expect(await bob.get(row.id)).toBeNull();
    expect(await bob.list(security.id)).toEqual([]);
    expect(await bob.findByFileHash("b".repeat(64))).toBeNull();
    await expect(bob.publish(row.id)).rejects.toThrow(/not found/);
    expect(await bob.deleteDraft(row.id)).toBe(false);
    expect(await bob.latestPublished(security.id)).toBeNull();
    expect((await bob.latestPublishedOf([security.id])).size).toBe(0);
    expect((await bob.latestDraftsOf([security.id])).size).toBe(0);
    expect((await alice.get(row.id))!.bearCase.status).toBe("draft");
  });

  it("journal repository functions never return another user's theses, notes or decisions", async () => {
    const security = await securityMasterRepository(db).ensure({ exchangeCode: "ASX", ticker: "JRN", name: "x", type: "stock", currency: "AUD" }, ALICE, "test");
    const alice = journalRepository(db, ALICE);
    const bob = journalRepository(db, BOB);
    await alice.addThesis({ securityId: security.id, statement: "s", wouldChangeMyMind: "w" });
    const note = await alice.addNote({ securityId: security.id, body: "n" });
    await alice.recordDecision({ securityId: security.id, action: "watch", decidedOn: "2026-12-16", reasons: "r" });
    expect(await bob.thesisHistory(security.id)).toEqual([]);
    expect((await bob.currentTheses([security.id])).size).toBe(0);
    expect(await bob.notes(security.id)).toEqual([]);
    expect(await bob.decisions(security.id)).toEqual([]);
    expect(await bob.allDecisions()).toEqual([]);
    expect(await bob.deleteNote(note.id)).toBe(false);
  });

  it("automation repository functions never return another user's automations, runs or alerts", async () => {
    const alice = automationsRepository(db, ALICE);
    const bob = automationsRepository(db, BOB);
    const a = await alice.create({ name: "Weekly summary", kind: "portfolio_summary", config: {}, schedule: "weekly", weekday: 5, minMateriality: "info" });
    const run = await alice.startRun({ automationId: a.id, trigger: "manual", runDate: "2026-12-16" });
    await alice.finishRun(run!.id, {
      status: "succeeded",
      alerts: [{ securityId: null, materiality: "info", title: "Summary", reason: "r", figures: {}, evidence: [], dedupeKey: "scope-1" }],
    });
    expect(await bob.get(a.id)).toBeNull();
    expect(await bob.list()).toEqual([]);
    expect(await bob.listRuns(a.id)).toEqual([]);
    expect(await bob.listAlerts({ includeDismissed: true })).toEqual([]);
    expect(await bob.unreadAlertCount()).toBe(0);
    expect(await bob.setEnabled(a.id, false)).toBeNull();
    expect(await alice.unreadAlertCount()).toBe(1);
  });

  it("predictions repository functions never return or resolve another user's predictions", async () => {
    const security = await securityMasterRepository(db).ensure({ exchangeCode: "ASX", ticker: "PRS", name: "x", type: "stock", currency: "AUD" }, ALICE, "test");
    await valuationsRepository(db, ALICE).saveVersion({ securityId: security.id, asOf: plainDate("2026-12-16"), inputs: exampleValuationInputs, dataSnapshot: {} });
    const alice = predictionsRepository(db, ALICE);
    const bob = predictionsRepository(db, BOB);
    expect(await bob.syncFromValuations()).toBe(0);
    expect(await alice.syncFromValuations()).toBe(5); // scenario odds on results, price convergence and three return horizons (D-036)
    expect(await bob.list()).toEqual([]);
    expect(await bob.due(plainDate("2040-01-01"))).toEqual([]);
    const [p] = await alice.list(security.id);
    await expect(
      bob.recordResolution(p!.id, { resolvedOn: plainDate("2030-01-01"), outcome: {} as never, brierScore: null, error: null }),
    ).rejects.toThrow();
  });

  it("valuation drafts repository functions never read or decide another user's drafts", async () => {
    const security = await securityMasterRepository(db).ensure({ exchangeCode: "ASX", ticker: "VDS", name: "x", type: "stock", currency: "AUD" }, ALICE, "test");
    const { draft } = await valuationDraftsRepository(db, ALICE).create({ securityId: security.id, inputs: exampleValuationInputs, source: "test" });
    const bob = valuationDraftsRepository(db, BOB);
    expect(await bob.get(draft.id)).toBeNull();
    expect(await bob.pending()).toEqual([]);
    expect(await bob.discard(draft.id)).toBe(false);
    expect((await valuationDraftsRepository(db, ALICE).get(draft.id))?.status).toBe("pending");
  });

  it("connector consents are written to the consenting user's audit log only", async () => {
    await connectorRepository(db, ALICE).recordConsent({ authorizationId: "scope_auth", approved: true, clientName: "Claude" });
    const own = await auditLogRepository(db, ALICE).page({ entityType: "connector_grants", page: 1, pageSize: 10 });
    const other = await auditLogRepository(db, BOB).page({ entityType: "connector_grants", page: 1, pageSize: 10 });
    expect(own.entries.map((e) => e.entityId)).toContain("scope_auth");
    expect(other.entries).toEqual([]);
    await connectorRepository(db, BOB).recordConsent({ authorizationId: "scope_auth_bob", approved: false, clientName: "Claude" });
    const aliceAfter = await auditLogRepository(db, ALICE).page({ entityType: "connector_grants", page: 1, pageSize: 10 });
    const bobAfter = await auditLogRepository(db, BOB).page({ entityType: "connector_grants", page: 1, pageSize: 10 });
    expect(aliceAfter.entries.map((e) => e.entityId)).not.toContain("scope_auth_bob");
    expect(bobAfter.entries.map((e) => e.entityId)).toEqual(["scope_auth_bob"]);
  });
});
