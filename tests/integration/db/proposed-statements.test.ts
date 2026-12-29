import { beforeAll, describe, expect, it } from "vitest";
import { companyStatementsRepository } from "@/core/db/repositories/company-statements";
import { securityMasterRepository } from "@/core/db/repositories/securities";
import { statementDraftsRepository } from "@/core/db/repositories/statement-drafts";
import { statementsWithDrafts } from "@/core/research/proposed-statements";
import { exampleStatementsFile } from "@/core/statements/fixtures/example-statements";
import { importStatementsFile } from "@/core/statements/import";
import { createTestDatabase, createUser } from "./test-database";

// Made-up company. The older file repeats a year with another cash figure, as a report before a restatement would.
const ALICE = "00000000-0000-4000-8000-0000000d0991";
let db: Awaited<ReturnType<typeof createTestDatabase>>["db"];

const file = (years: number, cash: number) => {
  const f = structuredClone(exampleStatementsFile());
  const move = (d: string) => `${Number(d.slice(0, 4)) - years}${d.slice(4)}`;
  for (const p of f.periods) {
    p.fiscalPeriod = `FY${Number(p.fiscalPeriod.slice(2)) - years}`;
    if (p.periodStart) p.periodStart = move(p.periodStart);
    p.periodEnd = move(p.periodEnd);
    for (const l of p.balanceSheet ?? []) if (l.code === "cash") l.value = String(cash);
  }
  return f;
};
const cashByYear = (list: Awaited<ReturnType<typeof statementsWithDrafts>>["statements"]) =>
  Object.fromEntries(list.filter((s) => s.type === "balance_sheet").map((s) => [s.fiscalPeriod, s.lineItems.find((l) => l.code === "cash")?.value.toString()]).sort());

beforeAll(async () => {
  const test = await createTestDatabase();
  db = test.db;
  await createUser(test.client, ALICE, "alice-proposed@example.com");
});

describe("statementsWithDrafts", () => {
  it("reads waiting copies as an import would: the newest report to give a year wins", async () => {
    const deps = { securities: securityMasterRepository(db), companyStatements: companyStatementsRepository(db, ALICE) };
    const { securityId } = await importStatementsFile(deps, ALICE, JSON.stringify(file(0, 11)), "newest");
    const base = cashByYear((await statementsWithDrafts(db, ALICE, securityId)).statements);
    const years = Object.keys(base);
    expect(new Set(Object.values(base))).toEqual(new Set(["11"]));

    const { exchange, code, name } = exampleStatementsFile().company;
    await statementDraftsRepository(db, ALICE).create({ exchange, code, companyName: name, periods: ["older"], body: JSON.stringify(file(1, 22)), source: "test" });
    const { statements, waiting } = await statementsWithDrafts(db, ALICE, securityId);
    const read = cashByYear(statements);
    expect(waiting).toBe(true);
    expect(years.map((y) => read[y])).toEqual(years.map(() => "11"));
    expect(Object.values(read).filter((v) => v === "22")).toHaveLength(1);

    // The import itself gives the same years and figures.
    await importStatementsFile(deps, ALICE, JSON.stringify(file(1, 22)), "older");
    await statementDraftsRepository(db, ALICE).pending().then((all) => Promise.all(all.map((d) => statementDraftsRepository(db, ALICE).discard(d.id))));
    const after = await statementsWithDrafts(db, ALICE, securityId);
    expect([after.waiting, cashByYear(after.statements)]).toEqual([false, read]);
  });
});
