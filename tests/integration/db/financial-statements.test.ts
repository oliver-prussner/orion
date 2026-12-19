import { readFileSync } from "node:fs";
import type { PGlite } from "@electric-sql/pglite";
import { beforeAll, describe, expect, it } from "vitest";
import { toDecimal } from "@/core/finance";
import { financialStatementsRepository } from "@/core/db/repositories/financial-statements";
import { parseSecCompanyFacts } from "@/core/marketdata/adapters/sec-edgar";
import { asAnonymous, asUser, createTestDatabase, createUser } from "./test-database";

// Same recording as the SEC adapter tests (public-domain SEC data).
const recorded = readFileSync(new URL("../../../src/core/marketdata/adapters/fixtures/sec-companyfacts-ko-excerpt.json", import.meta.url), "utf8");
const ALICE = "00000000-0000-4000-8000-00000000000a";
const source = { provider: "sec-edgar", licence: "public" as const, retrievedAt: new Date("2026-12-16T00:00:00Z") };

let client: PGlite;
let repo: ReturnType<typeof financialStatementsRepository>;
let securityId: string;

beforeAll(async () => {
  const t = await createTestDatabase();
  client = t.client;
  repo = financialStatementsRepository(t.db);
  await createUser(client, ALICE, "alice@example.com");
  const sec = await client.query<{ id: string }>(
    `insert into securities (exchange_id, ticker, name, type, currency)
     select id, 'KO', 'The Coca-Cola Company', 'stock', 'USD' from exchanges where code = 'NYSE' returning id`,
  );
  securityId = sec.rows[0]!.id;
});

describe("financial statements repository", () => {
  it("stores SEC statements as reported and reads them back exactly", async () => {
    const statements = parseSecCompanyFacts({ body: recorded });
    expect(await repo.upsert(securityId, statements, source)).toBe(statements.length);

    const stored = await repo.listForSecurity(securityId, { periodLength: "annual" });
    expect(stored).toHaveLength(statements.length);
    const income2025 = stored.find((s) => s.type === "income" && s.periodEnd === "2025-12-31")!;
    expect(income2025).toMatchObject({ fiscalPeriod: "FY2025", accountingStandard: "us_gaap", currency: "USD", provider: "sec-edgar", licence: "public" });
    const original = statements.find((s) => s.type === "income" && s.periodEnd === "2025-12-31")!;
    expect(income2025.lineItems.map((l) => [l.code, l.value.toString()])).toEqual(original.lineItems.map((l) => [l.code, l.value.toString()]));
  });

  it("keeps the same figures as one version, only moving retrieved_at", async () => {
    const before = await repo.listForSecurity(securityId);
    await repo.upsert(securityId, before, { ...source, retrievedAt: new Date("2026-12-16T12:00:00Z") });
    const after = await repo.listForSecurity(securityId);
    expect(after.map((s) => s.id)).toEqual(before.map((s) => s.id));
    expect(after.every((s) => s.retrievedAt.toISOString() === "2026-12-16T12:00:00.000Z" && s.knownAt.toISOString() === "2026-12-16T00:00:00.000Z")).toBe(true);
  });

  it("stores a restatement as a new version and keeps the old one for point-in-time reads", async () => {
    const [first] = (await repo.listForSecurity(securityId)).filter((s) => s.type === "income");
    const restated = { ...first!, lineItems: [{ code: "revenue", label: "Revenue", value: toDecimal("1") }] };
    await repo.upsert(securityId, [restated], { ...source, retrievedAt: new Date("2026-12-17T00:00:00Z") });

    const current = (await repo.listForSecurity(securityId)).find((s) => s.type === "income" && s.periodEnd === first!.periodEnd)!;
    expect(current.id).not.toBe(first!.id);
    expect(current.lineItems.map((l) => [l.code, l.value.toString()])).toEqual([["revenue", "1"]]);
    expect(current.knownAt.toISOString()).toBe("2026-12-17T00:00:00.000Z");

    // As Orion knew it on 16 December: the original figures, from the original row.
    const then = (await repo.listForSecurity(securityId, { asOf: new Date("2026-12-16T18:00:00Z") })).find(
      (s) => s.type === "income" && s.periodEnd === first!.periodEnd,
    )!;
    expect(then.id).toBe(first!.id);
    expect(then.lineItems).toEqual(first!.lineItems);
    // Before anything was known: nothing.
    expect(await repo.listForSecurity(securityId, { asOf: new Date("2026-12-15T00:00:00Z") })).toEqual([]);

    const chain = await client.query<{ supersedes_id: string | null; superseded_at: Date | null }>(
      "select supersedes_id, superseded_at from financial_reports where id in ($1, $2) order by known_at",
      [first!.id, current.id],
    );
    expect(chain.rows.map((r) => [r.supersedes_id, r.superseded_at?.toISOString() ?? null])).toEqual([
      [null, "2026-12-17T00:00:00.000Z"],
      [first!.id, null],
    ]);
  });

  it("allows only one current version of a period", async () => {
    await expect(
      client.query(
        `insert into financial_reports (security_id, statement_type, fiscal_period, period_start, period_end, period_length, accounting_standard, currency, unit, provider, licence, retrieved_at, known_at)
         select security_id, statement_type, fiscal_period, period_start, period_end, period_length, accounting_standard, currency, unit, provider, licence, retrieved_at, known_at
         from financial_reports where superseded_at is null limit 1`,
      ),
    ).rejects.toThrow(/financial_reports_period_uq/);
  });

  it("is readable by signed-in users only and writable only by the server", async () => {
    const count = await asUser(client, ALICE, (tx) => tx.query<{ n: number }>("select count(*)::int as n from financial_line_items"));
    expect(count.rows[0]!.n).toBeGreaterThan(0);
    const anon = await asAnonymous(client, (tx) => tx.query<{ n: number }>("select count(*)::int as n from financial_reports"));
    expect(anon.rows[0]!.n).toBe(0);
    await expect(asUser(client, ALICE, (tx) => tx.query("delete from financial_reports"))).resolves.toMatchObject({ affectedRows: 0 });
  });

  it("refuses a duplicate standard code on one report and an empty label", async () => {
    const [report] = (await client.query<{ id: string }>("select id from financial_reports limit 1")).rows;
    const insert = (code: string | null, label: string, position: number) =>
      client.query("insert into financial_line_items (report_id, code, label, value, position) values ($1, $2, $3, 1, $4)", [report!.id, code, label, position]);
    await insert("dividends_paid", "Dividends", 90).catch(() => undefined);
    await expect(insert("dividends_paid", "Dividends again", 91)).rejects.toThrow(/financial_line_items_code_uq/);
    await expect(insert(null, " ", 92)).rejects.toThrow(/label_present/);
  });
});
