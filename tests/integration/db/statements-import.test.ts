import type { PGlite } from "@electric-sql/pglite";
import { beforeAll, describe, expect, it } from "vitest";
import { companyStatementsRepository, storeSkippedYears } from "@/core/db/repositories/company-statements";
import { financialStatementsRepository } from "@/core/db/repositories/financial-statements";
import { securityMasterRepository } from "@/core/db/repositories/securities";
import { COMPANY_REPORT_PROVIDER } from "@/core/statements/file";
import { exampleStatementsFile } from "@/core/statements/fixtures/example-statements";
import { importStatementsFile, StatementsImportError } from "@/core/statements/import";
import { asUser, createTestDatabase, createUser } from "./test-database";

const ALICE = "00000000-0000-4000-8000-00000000000a";

let client: PGlite;
let db: Awaited<ReturnType<typeof createTestDatabase>>["db"];

const deps = (userId: string) => ({ securities: securityMasterRepository(db), companyStatements: companyStatementsRepository(db, userId) });

beforeAll(async () => {
  ({ client, db } = await createTestDatabase());
  await createUser(client, ALICE, "alice@example.com");
});

describe("statements import", () => {
  it("stores the statements as company-reported, keeps the file and audits the import", async () => {
    const raw = JSON.stringify(exampleStatementsFile());
    const result = await importStatementsFile(deps(ALICE), ALICE, raw, "example.json", new Date("2026-12-19T01:00:00Z"));
    expect(result.statementsWritten).toBe(6);

    const stored = await financialStatementsRepository(db).listForSecurity(result.securityId, { periodLength: "annual" });
    expect(stored).toHaveLength(6);
    expect(stored.every((s) => s.provider === COMPANY_REPORT_PROVIDER && s.licence === "personal")).toBe(true);
    const balance = stored.find((s) => s.type === "balance_sheet" && s.fiscalPeriod === "FY2026")!;
    expect(balance.lineItems.find((l) => l.code === "total_assets")?.value.toString()).toBe("98000");
    expect(balance.unit.toString()).toBe("1000");

    const raws = await client.query<{ request_key: string; body: string }>("select request_key, body from provider_responses where provider = 'company-report'");
    expect(raws.rows).toEqual([{ request_key: "statements/ASX:ZZX", body: raw }]);

    const audit = await asUser(client, ALICE, (tx) =>
      tx.query<{ entity_type: string; after: { periods: string[]; statements: number; source: { url: string } } }>(
        "select entity_type, after from audit_log where entity_type = 'financial_reports'",
      ),
    );
    expect(audit.rows).toHaveLength(1);
    expect(audit.rows[0]!.after).toMatchObject({ periods: ["FY2026", "FY2025"], statements: 6, source: { url: "https://example.com/annual-report-2026.pdf" } });
  });

  it("replaces a period's figures when a corrected file is imported", async () => {
    const file = exampleStatementsFile();
    file.periods[0]!.income.find((l) => l.code === "revenue")!.value = "41300";
    const result = await importStatementsFile(deps(ALICE), ALICE, JSON.stringify(file), "corrected.json");
    const stored = await financialStatementsRepository(db).listForSecurity(result.securityId, { periodLength: "annual" });
    expect(stored).toHaveLength(6);
    const income = stored.find((s) => s.type === "income" && s.fiscalPeriod === "FY2026")!;
    expect(income.lineItems.find((l) => l.code === "revenue")?.value.toString()).toBe("41300");
  });

  it("keeps a newer report's figures when an older report is imported later, and adds only the missing year", async () => {
    // An older (2025) report: FY2025 as first reported, and FY2024. Orion already holds FY2026 and FY2025 from the 2026 report.
    const file = exampleStatementsFile();
    const fy2025 = file.periods[1]!;
    fy2025.income.find((l) => l.code === "revenue")!.value = "1";
    const fy2024 = { ...structuredClone(fy2025), fiscalPeriod: "FY2024", periodStart: "2023-07-01", periodEnd: "2024-06-30" };
    file.periods = [fy2025, fy2024];
    file.source = { ...file.source, title: "Example Ltd Annual Report 2025", url: "https://example.com/annual-report-2025.pdf", publishedOn: "2025-08-20" };
    const checked = JSON.stringify(file);
    const before = (await financialStatementsRepository(db).listForSecurity((await securityMasterRepository(db).findActive("ASX", ["ZZX"])).get("ZZX")!.id, { periodLength: "annual" }))
      .find((s) => s.type === "income" && s.fiscalPeriod === "FY2025")!
      .lineItems.find((l) => l.code === "revenue")!.value.toString();

    const result = await importStatementsFile(deps(ALICE), ALICE, checked, "older.json");
    expect(result.keptNewer).toEqual(["FY2025"]);
    expect(result.statementsWritten).toBe(3);
    expect(result.warnings.at(-1)).toBe("FY2025 kept the figures from the newer report already imported, which may have restated them. The other years in this file were added.");
    const stored = await financialStatementsRepository(db).listForSecurity(result.securityId, { periodLength: "annual" });
    expect(stored).toHaveLength(9);
    expect(stored.find((s) => s.type === "income" && s.fiscalPeriod === "FY2025")!.lineItems.find((l) => l.code === "revenue")!.value.toString()).toBe(before);
    expect(stored.some((s) => s.fiscalPeriod === "FY2024")).toBe(true);
  });

  /** The 2025 report again, copied with one more line in each year. */
  const fullerOlderFile = () => {
    const file = exampleStatementsFile();
    const fy2025 = file.periods[1]!;
    fy2025.income.find((l) => l.code === "revenue")!.value = "1";
    fy2025.income.push({ label: "None reported", code: "interest_income", value: "0" });
    file.periods = [fy2025, { ...structuredClone(fy2025), fiscalPeriod: "FY2024", periodStart: "2023-07-01", periodEnd: "2024-06-30" }];
    file.source = { ...file.source, title: "Example Ltd Annual Report 2025", url: "https://example.com/annual-report-2025.pdf", publishedOn: "2025-08-20" };
    return JSON.stringify(file);
  };
  const interestIncome = async (securityId: string, year: string) =>
    (await financialStatementsRepository(db).listForSecurity(securityId, { periodLength: "annual" }))
      .find((s) => s.type === "income" && s.fiscalPeriod === year)!
      .lineItems.filter((l) => l.label === "None reported").length;

  it("stores a fuller copy of the report that gave a year, even when later years are held", async () => {
    const result = await importStatementsFile(deps(ALICE), ALICE, fullerOlderFile(), "older-full.json");
    expect(result.keptNewer).toEqual(["FY2025"]);
    expect(result.statementsWritten).toBe(3);
    expect([await interestIncome(result.securityId, "FY2024"), await interestIncome(result.securityId, "FY2025")]).toEqual([1, 0]);
  });

  it("stores the years an earlier import wrongly skipped, once", async () => {
    // As the old rule left it: the fuller file was accepted and kept, but FY2024 still came from the first copy.
    const security = (await securityMasterRepository(db).findActive("ASX", ["ZZX"])).get("ZZX")!.id;
    await client.query(
      `insert into audit_log (user_id, actor, action, entity_type, entity_id, after)
       select user_id, actor, action, entity_type, entity_id, after || '{"keptNewerReportFor": ["FY2025", "FY2024"]}'::jsonb
       from audit_log where entity_type = 'financial_reports' and after ->> 'file' = 'older-full.json'`,
    );
    await client.query("delete from financial_line_items where label = 'None reported'");
    expect(await interestIncome(security, "FY2024")).toBe(0);

    expect(await storeSkippedYears(db, new Date("2027-01-02T00:00:00Z"))).toEqual({ files: 1, statementsWritten: 3 });
    expect([await interestIncome(security, "FY2024"), await interestIncome(security, "FY2025")]).toEqual([1, 0]);
    expect(await storeSkippedYears(db, new Date("2027-01-03T00:00:00Z"))).toEqual({ files: 0, statementsWritten: 0 });
  });

  it("stores nothing from a file with problems", async () => {
    const file = exampleStatementsFile();
    file.company.code = "ZZY";
    file.periods[0]!.balanceSheet.find((l) => l.code === "total_assets")!.value = "1";
    await expect(importStatementsFile(deps(ALICE), ALICE, JSON.stringify(file), "bad.json")).rejects.toThrow(StatementsImportError);
    const found = await securityMasterRepository(db).findActive("ASX", ["ZZY"]);
    expect(found.size).toBe(0);
  });
});
