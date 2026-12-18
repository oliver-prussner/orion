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

  it("replaces a period's lines when the provider restates it", async () => {
    const [first] = (await repo.listForSecurity(securityId)).filter((s) => s.type === "income");
    const restated = { ...first!, lineItems: [{ code: "revenue", label: "Revenue", value: toDecimal("1") }] };
    await repo.upsert(securityId, [restated], { ...source, retrievedAt: new Date("2026-12-17T00:00:00Z") });
    const again = (await repo.listForSecurity(securityId)).find((s) => s.id === first!.id)!;
    expect(again.lineItems.map((l) => [l.code, l.value.toString()])).toEqual([["revenue", "1"]]);
    expect(again.retrievedAt.toISOString()).toBe("2026-12-17T00:00:00.000Z");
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
