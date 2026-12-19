import type { PGlite } from "@electric-sql/pglite";
import { beforeAll, describe, expect, it } from "vitest";
import { CashFlowReportError, cashFlowReportsRepository, type CashFlowReportInput } from "@/core/db/repositories/cash-flows";
import { currency, plainDate, toDecimal as d } from "@/core/finance";
import { asUser, createTestDatabase, createUser } from "./test-database";

// Made-up explorer and figures (issue #198).
const ALICE = "00000000-0000-4000-8000-0000000001c1";
const BOB = "00000000-0000-4000-8000-0000000001c2";
let client: PGlite;
let db: Awaited<ReturnType<typeof createTestDatabase>>["db"];
let securityId: string;

beforeAll(async () => {
  ({ client, db } = await createTestDatabase());
  await createUser(client, ALICE, "alice-cash@example.com");
  await createUser(client, BOB, "bob-cash@example.com");
  const sec = await client.query<{ id: string }>(
    `insert into securities (exchange_id, ticker, name, type, currency) select id, 'EXP', 'Explorer Example Ltd', 'stock', 'AUD' from exchanges where code = 'ASX' returning id`,
  );
  securityId = sec.rows[0]!.id;
});

const input = (quarterEnded: string, cash = "5000000"): CashFlowReportInput => ({
  securityId,
  form: "5B",
  quarterEnded: plainDate(quarterEnded),
  currency: currency("AUD"),
  cash: d(cash),
  operating: d("-400000.5"),
  investing: d(-1_100_000),
  financing: null,
  unusedFacilities: d(0),
  sharesOnIssue: d(250_000_000),
  sourceDescription: "Appendix 5B",
  sourceUrl: "https://example.com/5b.pdf",
});

describe("cash flow reports", () => {
  it("saves exact figures, lists latest first, refuses a second report for a quarter and audits changes", async () => {
    const repo = cashFlowReportsRepository(db, ALICE);
    const first = await repo.add(input("2026-06-30"));
    await repo.add(input("2026-09-30", "3500000"));
    await expect(repo.add(input("2026-09-30"))).rejects.toThrow(CashFlowReportError);
    const list = await repo.list(securityId);
    expect(list.map((r) => [r.quarterEnded, r.cash.toString(), r.operating.toString()])).toEqual([
      ["2026-09-30", "3500000", "-400000.5"],
      ["2026-06-30", "5000000", "-400000.5"],
    ]);
    expect(await repo.delete(first.id)).toBe(true);
    const audit = await client.query<{ action: string }>(`select action from audit_log where entity_type = 'cash_flow_reports' order by created_at`);
    expect(audit.rows.map((r) => r.action).sort()).toEqual(["create", "create", "delete"]);
  });

  it("keeps each user's reports to themselves", async () => {
    expect(await cashFlowReportsRepository(db, BOB).list(securityId)).toEqual([]);
    const seen = await asUser(client, BOB, (tx) => tx.query("select * from cash_flow_reports"));
    expect(seen.rows).toEqual([]);
    await expect(cashFlowReportsRepository(db, ALICE).add({ ...input("2026-12-31"), sourceUrl: "http://x" })).rejects.toThrow(/https/);
  });
});
