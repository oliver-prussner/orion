import { axeBuilder } from "./axe";
import { expect, test } from "@playwright/test";
import postgres from "postgres";
import { exampleStatementsFile } from "@/core/statements/fixtures/example-statements";
import { securityCode } from "./codes";

// Needs the e2e database (scripts/e2e/setup-database.sh). Made-up figures only.
test.skip(!process.env.DATABASE_URL, "No database for end-to-end tests in this environment");

test("make statements instructions, check a file, import it and open the company", async ({ page }) => {
  await page.goto("/research");
  await expect(page.getByRole("link", { name: "Import them from its annual report" })).toHaveAttribute("href", "/research/statements");
  await page.goto("/research/statements");

  // Step 1: the instructions to paste into a Claude chat.
  await page.getByLabel("Code").fill("zzx");
  await page.getByLabel("Company name").fill("Example Ltd");
  await page.getByRole("button", { name: "Make instructions" }).click();
  await expect(page.getByLabel("Statements instructions", { exact: true })).toHaveValue(/Example Ltd \(ASX:ZZX\)/);

  // An unbalanced balance sheet is refused with the period named.
  const broken = exampleStatementsFile();
  broken.periods[0]!.balanceSheet.find((l) => l.code === "total_assets")!.value = "1";
  await page.getByLabel("Or paste the file's contents").fill(JSON.stringify(broken));
  await page.getByRole("button", { name: "Check", exact: true }).click();
  await expect(page.getByRole("status")).toContainText("The statements file has problems");
  await expect(page.getByText("FY2026 balance sheet: total assets (1) differ")).toBeVisible();

  // A valid file shows its key figures, then imports.
  await page.getByLabel("Or paste the file's contents").fill(JSON.stringify(exampleStatementsFile()));
  await page.getByRole("button", { name: "Check", exact: true }).click();
  await expect(page.getByRole("status")).toContainText("The file is valid: 6 statements for Example Ltd");
  const preview = page.getByRole("table", { name: /Key figures/ });
  await expect(preview).toContainText("AUD, in thousands");
  await expect(preview.getByRole("row", { name: /FY2026/ })).toContainText("41230");
  // WCAG A/AA (issue #107), with the preview showing.
  const results = await (await axeBuilder(page)).withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"]).analyze();
  expect(results.violations.map((v) => v.id)).toEqual([]);

  await page.getByRole("button", { name: "Import statements" }).click();
  await expect(page.getByRole("status")).toContainText("Imported 6 statements for Example Ltd (ASX: ZZX)");
  await page.getByRole("link", { name: "Open the company" }).click();
  await expect(page).toHaveURL(/\/research\/security\/[0-9a-f-]{36}$/);
  await expect(page.getByRole("heading", { level: 1 })).toContainText("Example Ltd");
  await expect(page.getByRole("main").getByText("ASX: ZZX", { exact: true })).toBeVisible();
});

test("statements Claude saved through the connector wait as drafts until imported or discarded", async ({ page }) => {
  const code = securityCode("D");
  const file = exampleStatementsFile();
  file.company.code = code;
  const other = { ...file, company: { ...file.company, code: `${code}X`.slice(0, 10) } };
  const sql = postgres(process.env.DATABASE_URL!, { max: 1 });
  try {
    for (const f of [file, other]) {
      await sql`
        insert into statement_drafts (user_id, exchange, code, company_name, periods, body, source)
        values (${process.env.ORION_E2E_USER_ID!}, 'ASX', ${f.company.code}, 'Example Ltd', ${sql.json(["FY2026", "FY2025"])}, ${JSON.stringify(f)}, 'Orion connector')`;
    }
  } finally {
    await sql.end();
  }

  await page.goto("/research/statements");
  const drafts = page.getByRole("list", { name: "Statements drafts" });
  const draft = drafts.getByRole("listitem").filter({ hasText: `(ASX: ${code}):` });
  await expect(draft).toContainText("From Orion connector");
  await expect(draft.getByRole("table", { name: /Key figures/ }).getByRole("row", { name: /FY2026/ })).toContainText("41230");
  await draft.getByRole("button", { name: `Import ${code} statements` }).click();
  await expect(draft).toHaveCount(0);

  const second = drafts.getByRole("listitem").filter({ hasText: `(ASX: ${other.company.code}):` });
  await second.getByRole("button", { name: `Discard ${other.company.code} statements` }).click();
  await expect(second).toHaveCount(0);

  // The imported draft's company now has statements; the discarded one was never created.
  const check = postgres(process.env.DATABASE_URL!, { max: 1 });
  try {
    const rows = await check<{ ticker: string; n: number }[]>`
      select s.ticker, count(f.id)::int as n from securities s left join financial_reports f on f.security_id = s.id
      where s.ticker in (${code}, ${other.company.code}) group by s.ticker`;
    expect(rows).toEqual([{ ticker: code, n: 6 }]);
  } finally {
    await check.end();
  }
});

test("import all waiting statements drafts with one button, after seeing which", async ({ page }) => {
  const code = securityCode("D");
  const files = [code, `${code}Y`.slice(0, 10)].map((c) => {
    const f = exampleStatementsFile();
    f.company.code = c;
    return f;
  });
  const sql = postgres(process.env.DATABASE_URL!, { max: 1 });
  try {
    // Earlier tests' imports happened a while ago, so the message counts only this press.
    await sql`update statement_drafts set decided_at = decided_at - interval '1 hour' where user_id = ${process.env.ORION_E2E_USER_ID!} and status = 'imported'`;
    for (const f of files) {
      await sql`
        insert into statement_drafts (user_id, exchange, code, company_name, periods, body, source)
        values (${process.env.ORION_E2E_USER_ID!}, 'ASX', ${f.company.code}, 'Example Ltd', ${sql.json(["FY2026", "FY2025"])}, ${JSON.stringify(f)}, 'Orion connector')`;
    }
  } finally {
    await sql.end();
  }

  await page.setViewportSize({ width: 390, height: 664 }); // a phone, where the message used to be off the screen
  await page.goto("/research/statements");
  const all = page.getByRole("form", { name: "Import all statements drafts" });
  for (const f of files) await expect(all).toContainText(`Example Ltd (ASX: ${f.company.code}): FY2026, FY2025`);
  await all.getByRole("button", { name: "Import all 2" }).click();
  await expect(page.getByRole("list", { name: "Statements drafts" })).toHaveCount(0);
  const done = page.getByRole("status").filter({ hasText: "Done: 2 files of accounts imported" });
  await expect(done).toContainText(files[0]!.company.code);
  await expect(done).toBeInViewport();
  await expect(page.getByText("Nothing is waiting to be imported.")).toBeVisible();

  const check = postgres(process.env.DATABASE_URL!, { max: 1 });
  try {
    const rows = await check<{ ticker: string; n: number }[]>`
      select s.ticker, count(f.id)::int as n from securities s join financial_reports f on f.security_id = s.id
      where s.ticker in ${check(files.map((f) => f.company.code))} group by s.ticker order by s.ticker`;
    expect(rows).toEqual(files.map((f) => ({ ticker: f.company.code, n: 6 })).sort((a, b) => a.ticker.localeCompare(b.ticker)));
  } finally {
    await check.end();
  }
});
