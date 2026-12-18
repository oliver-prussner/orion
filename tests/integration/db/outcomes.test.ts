import type { PGlite } from "@electric-sql/pglite";
import { beforeAll, describe, expect, it } from "vitest";
import { currency, plainDate, toDecimal, type PlainDate } from "@/core/finance";
import { financialStatementsRepository } from "@/core/db/repositories/financial-statements";
import { outcomesRepository } from "@/core/db/repositories/outcomes";
import type { FinancialStatement } from "@/core/marketdata/types";
import { asUser, createTestDatabase, createUser } from "./test-database";

// Made-up company and figures only.
const ALICE = "00000000-0000-4000-8000-00000000000a";
const BOB = "00000000-0000-4000-8000-00000000000b";
const AUD = currency("AUD");
let client: PGlite;
let db: Awaited<ReturnType<typeof createTestDatabase>>["db"];
let securityId: string;

const statement = (type: FinancialStatement["type"], fy: string, end: PlainDate, lines: Record<string, string>): FinancialStatement => ({
  type,
  fiscalPeriod: fy,
  periodStart: plainDate(`${Number(end.slice(0, 4)) - 1}-07-01`),
  periodEnd: end,
  periodLength: "annual",
  accountingStandard: "ifrs",
  currency: AUD,
  unit: toDecimal("1000000"),
  lineItems: Object.entries(lines).map(([code, value]) => ({ code, label: code, value: toDecimal(value) })),
});

const store = (statements: FinancialStatement[], retrievedAt: string) =>
  financialStatementsRepository(db).upsert(securityId, statements, { provider: "test", licence: "personal", retrievedAt: new Date(retrievedAt) });

beforeAll(async () => {
  ({ client, db } = await createTestDatabase());
  await createUser(client, ALICE, "alice@example.com");
  await createUser(client, BOB, "bob@example.com");
  await client.query(`insert into exchanges (code, mic, name, country, currency, time_zone) values ('TST', 'XTST', 'Test', 'AU', 'AUD', 'Australia/Sydney')`);
  const sec = await client.query<{ id: string }>(
    `insert into securities (exchange_id, ticker, name, type, currency) select id, 'OUT', 'Outcome Ltd', 'stock', 'AUD' from exchanges where code = 'TST' returning id`,
  );
  securityId = sec.rows[0]!.id;
});

const repo = () => outcomesRepository(db, ALICE);
const FY26 = plainDate("2026-06-30");

describe("outcomes repository", () => {
  it("records annual outcomes from stored statements once, with the lines used", async () => {
    await store(
      [
        statement("income", "FY2026", FY26, { revenue: "110", operating_income: "22" }),
        statement("cash_flow", "FY2026", FY26, { operating_cash_flow: "18", capital_expenditure: "5" }),
      ],
      "2026-09-01T00:00:00Z",
    );
    const written = await repo().recordFromStatements(securityId, "test");
    expect(written.map((o) => [o.metric, o.value.toString()])).toEqual([
      ["revenue", "110000000"],
      ["ebit", "22000000"],
      ["free_cash_flow", "13000000"],
    ]);
    expect(written[2]!.source).toMatchObject({ kind: "statement", provider: "test", lines: { operating_cash_flow: "18000000", capital_expenditure: "5000000" } });

    // Running again with the same figures writes nothing.
    expect(await repo().recordFromStatements(securityId, "test")).toEqual([]);

    const audit = await client.query<{ n: number }>(`select count(*)::int n from audit_log where entity_type = 'outcomes' and user_id = $1`, [ALICE]);
    expect(audit.rows[0]!.n).toBe(3);
  });

  it("records a restated figure as a correction and keeps the original", async () => {
    await store([statement("income", "FY2026", FY26, { revenue: "108", operating_income: "22" })], "2026-10-01T00:00:00Z");
    const [correction] = await repo().recordFromStatements(securityId, "test");
    expect(correction).toMatchObject({ metric: "revenue", correctionReason: "Reported figure changed in test data (restatement or correction)." });
    expect(correction!.value.toString()).toBe("108000000");

    const current = await repo().current(securityId);
    expect(current.find((o) => o.metric === "revenue")!.value.toString()).toBe("108000000");
    const history = (await repo().history(securityId)).filter((o) => o.metric === "revenue");
    expect(history.map((o) => o.value.toString())).toEqual(["110000000", "108000000"]);
    expect(history[1]!.supersedesId).toBe(history[0]!.id);
  });

  it("records a typed figure with its source, and a second one only as a correction with a reason", async () => {
    const FY25 = plainDate("2025-06-30");
    const first = await repo().recordManual({ securityId, fiscalPeriod: "FY2025", periodEnd: FY25, metric: "ebit", value: toDecimal("19000000"), currency: AUD, description: "FY2025 annual report, page 40" });
    expect(first.source).toEqual({ kind: "manual", description: "FY2025 annual report, page 40", url: null });

    const again = { securityId, fiscalPeriod: "FY2025", periodEnd: FY25, metric: "ebit" as const, value: toDecimal("19500000"), currency: AUD, description: "FY2025 annual report, page 41" };
    await expect(repo().recordManual(again)).rejects.toThrow(/give a reason/);
    const fixed = await repo().recordManual({ ...again, correctionReason: "Typed the wrong line" });
    expect(fixed.supersedesId).toBe(first.id);

    await expect(repo().recordManual({ ...again, description: " " })).rejects.toThrow(/where the figure comes from/);
    await expect(repo().recordManual({ ...again, periodEnd: plainDate("2024-06-30"), fiscalPeriod: "FY2024", correctionReason: "x" })).rejects.toThrow(/nothing to correct/);
  });

  it("never edits or deletes an outcome", async () => {
    await expect(client.query("update outcomes set value = 1")).rejects.toThrow(/immutable/);
    await expect(client.query("delete from outcomes")).rejects.toThrow(/immutable/);
  });

  it("keeps each user's outcomes to themselves", async () => {
    const seen = await asUser(client, BOB, (tx) => tx.query("select id from outcomes"));
    expect(seen.rows).toHaveLength(0);
    expect(await outcomesRepository(db, BOB).current(securityId)).toEqual([]);
    const [alice] = (await client.query<{ id: string }>("select id from outcomes limit 1")).rows;
    await expect(
      client.query(
        `insert into outcomes (user_id, security_id, fiscal_period, period_end, metric, value, currency, source_kind, source, supersedes_id, correction_reason)
         values ($1, $2, 'FY2026', '2026-06-30', 'revenue', 1, 'AUD', 'manual', '{}', $3, 'x')`,
        [BOB, securityId, alice!.id],
      ),
    ).rejects.toThrow(/not an earlier record/);
  });
});
