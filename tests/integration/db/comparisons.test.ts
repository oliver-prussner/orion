import type { PGlite } from "@electric-sql/pglite";
import { beforeAll, describe, expect, it } from "vitest";
import { ComparisonSetInputError, comparisonsRepository } from "@/core/db/repositories/comparisons";
import { asUser, createTestDatabase, createUser } from "./test-database";

const ALICE = "00000000-0000-4000-8000-00000000000a";
const BOB = "00000000-0000-4000-8000-00000000000b";
let client: PGlite;
let db: Awaited<ReturnType<typeof createTestDatabase>>["db"];
const sec: string[] = [];

beforeAll(async () => {
  ({ client, db } = await createTestDatabase());
  await createUser(client, ALICE, "alice@example.com");
  await createUser(client, BOB, "bob@example.com");
  const ex = await client.query<{ id: string }>("select id from exchanges where code = 'ASX'");
  // Made-up securities; real holdings never go in the repository.
  for (const t of ["AAA", "BBB", "CCC"]) {
    const r = await client.query<{ id: string }>(
      `insert into securities (exchange_id, ticker, name, type, currency) values ($1, $2, $3, 'stock', 'AUD') returning id`,
      [ex.rows[0]!.id, t, `${t} Test Ltd`],
    );
    sec.push(r.rows[0]!.id);
  }
});

describe("comparisons repository", () => {
  it("creates a set with members in order and audits every row", async () => {
    const repo = comparisonsRepository(db, ALICE);
    const set = await repo.createSet({ name: "Miners", purpose: "Which balance sheet is stronger?", securityIds: [sec[1]!, sec[0]!] });
    const view = await repo.getSet(set.id);
    expect(view!.members.map((m) => m.security.ticker)).toEqual(["BBB", "AAA"]);
    expect(view!.members[0]!.exchangeCode).toBe("ASX");
    expect(await repo.listSets()).toEqual([expect.objectContaining({ name: "Miners", memberCount: 2 })]);
    const audit = await client.query<{ entity_type: string }>("select entity_type from audit_log where user_id = $1 and entity_type like 'comparison%'", [ALICE]);
    expect(audit.rows.map((r) => r.entity_type).sort()).toEqual(["comparison_set_members", "comparison_set_members", "comparison_sets"]);
  });

  it("replaces members and their order", async () => {
    const repo = comparisonsRepository(db, ALICE);
    const set = await repo.createSet({ name: "Reorder", securityIds: [sec[0]!, sec[1]!] });
    expect(await repo.replaceMembers(set.id, [sec[2]!, sec[1]!, sec[0]!])).toBe(true);
    expect((await repo.getSet(set.id))!.members.map((m) => m.security.ticker)).toEqual(["CCC", "BBB", "AAA"]);
  });

  it("refuses too few, duplicated or unknown companies, and leaves nothing behind", async () => {
    const repo = comparisonsRepository(db, ALICE);
    await expect(repo.createSet({ name: "One", securityIds: [sec[0]!] })).rejects.toThrow(ComparisonSetInputError);
    await expect(repo.createSet({ name: "Dup", securityIds: [sec[0]!, sec[0]!] })).rejects.toThrow(/more than once/);
    await expect(repo.createSet({ name: "Ghost", securityIds: [sec[0]!, "00000000-0000-4000-8000-0000000000ff"] })).rejects.toThrow(/security master/);
    expect((await repo.listSets()).map((s) => s.name)).not.toContain("Ghost");
    await expect(repo.createSet({ name: " ", securityIds: [sec[0]!, sec[1]!] })).rejects.toThrow();
  });

  it("deletes a set with its members", async () => {
    const repo = comparisonsRepository(db, ALICE);
    const set = await repo.createSet({ name: "Temp", securityIds: [sec[0]!, sec[1]!] });
    expect(await repo.deleteSet(set.id)).toBe(true);
    expect(await repo.getSet(set.id)).toBeNull();
    const left = await client.query("select 1 from comparison_set_members where comparison_set_id = $1", [set.id]);
    expect(left.rows).toHaveLength(0);
  });

  it("row-level security and the same-user trigger keep sets private", async () => {
    const set = await comparisonsRepository(db, ALICE).createSet({ name: "Private", securityIds: [sec[0]!, sec[1]!] });
    const seen = await asUser(client, BOB, (tx) => tx.query("select id from comparison_sets where id = $1", [set.id]));
    expect(seen.rows).toHaveLength(0);
    await expect(
      client.query("insert into comparison_set_members (user_id, comparison_set_id, security_id, position) values ($1, $2, $3, 5)", [BOB, set.id, sec[2]!]),
    ).rejects.toThrow(/does not belong/);
  });
});

describe("comparison from stored statements", () => {
  it("aligns stored annual statements and names a strongest company (made-up figures)", async () => {
    const { financialStatementsRepository } = await import("@/core/db/repositories/financial-statements");
    const { statementsDataSource } = await import("@/modules/comparisons/services/statements-data-source");
    const { buildComparison } = await import("@/modules/comparisons/services/build-comparison");
    const { plainDate, toDecimal } = await import("@/core/finance");
    const store = financialStatementsRepository(db);

    // Two years each; A is more profitable and generates more cash, B grows faster and borrows less.
    const year = (end: string, f: Record<string, string>) => {
      const li = (codes: string[]) => codes.filter((c) => f[c] !== undefined).map((c) => ({ label: c, code: c, value: toDecimal(f[c]!) }));
      const base = { fiscalPeriod: `FY${end.slice(0, 4)}`, periodStart: plainDate(`${Number(end.slice(0, 4)) - 1}-07-01`), periodEnd: plainDate(end), periodLength: "annual" as const, accountingStandard: "ifrs" as const, currency: "AUD" as const, unit: toDecimal(1) };
      return [
        { ...base, type: "income" as const, lineItems: li(["revenue", "cost_of_revenue", "operating_income", "interest_expense", "pretax_income", "income_tax", "net_income"]) },
        { ...base, type: "balance_sheet" as const, lineItems: li(["cash", "current_debt", "long_term_debt", "shareholders_equity"]) },
        { ...base, type: "cash_flow" as const, lineItems: li(["operating_cash_flow", "capital_expenditure"]) },
      ];
    };
    const a = { revenue: "1000", cost_of_revenue: "400", operating_income: "300", interest_expense: "20", pretax_income: "280", income_tax: "84", net_income: "196", cash: "100", current_debt: "50", long_term_debt: "450", shareholders_equity: "800", operating_cash_flow: "320", capital_expenditure: "60" };
    const b = { revenue: "1000", cost_of_revenue: "700", operating_income: "100", interest_expense: "5", pretax_income: "95", income_tax: "28", net_income: "67", cash: "200", current_debt: "0", long_term_debt: "100", shareholders_equity: "900", operating_cash_flow: "120", capital_expenditure: "70" };
    const source = { provider: "test" as never, licence: "personal" as const, retrievedAt: new Date("2026-12-18T00:00:00Z") };
    await store.upsert(sec[0]!, [...year("2024-06-30", { ...a, revenue: "950" }), ...year("2025-06-30", a)], source);
    await store.upsert(sec[1]!, [...year("2024-06-30", { ...b, revenue: "700" }), ...year("2025-06-30", b)], source);

    const result = await buildComparison(
      [
        { securityId: sec[0]!, label: "ASX:AAA" },
        { securityId: sec[1]!, label: "ASX:BBB" },
      ],
      statementsDataSource(store),
    );
    expect(result.rows.map((r) => r.anchorEnd)).toEqual(["2025-06-30", "2024-06-30"]);
    expect(result.rows[0]!.flags).toEqual([]);
    // Gross margin: A (1000 - 400) / 1000 = 0.6, B 0.3. Revenue growth: A 1000/950 - 1, B 1000/700 - 1.
    expect(result.values.get(sec[0]!)!.get("gross_margin")).toEqual({ value: toDecimal("0.6") });
    const growth = result.assessment.dimensions.find((d) => d.dimension === "growth")!;
    expect(growth.leader).toBe(sec[1]);
    // A leads profitability, cash flow and returns on capital; B leads growth and the balance sheet.
    expect(result.assessment.conclusion).toEqual({ kind: "strongest", companyId: sec[0], dimensionsLed: 3, dimensionsCovered: 5 });
  });
});
