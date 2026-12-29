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
  await page.getByText("1. Make the instructions").click();
  await page.getByLabel("Code").fill("zzx");
  await page.getByLabel("Company name").fill("Example Ltd");
  await page.getByRole("button", { name: "Make instructions" }).click();
  await expect(page.getByLabel("Statements instructions", { exact: true })).toHaveValue(/Example Ltd \(ASX:ZZX\)/);

  // An unbalanced balance sheet is refused with the period named.
  await page.getByText("2. Check and import the file").click();
  const broken = exampleStatementsFile();
  broken.periods[0]!.balanceSheet.find((l) => l.code === "total_assets")!.value = "1";
  await page.getByLabel("Or paste the file's contents").fill(JSON.stringify(broken));
  await page.getByRole("button", { name: "Check", exact: true }).click();
  await expect(page.getByRole("status").filter({ hasText: "The statements file has problems" })).toBeVisible();
  await expect(page.getByText("FY2026 balance sheet: total assets (1) differ")).toBeVisible();

  // A valid file shows its key figures, then imports.
  await page.getByLabel("Or paste the file's contents").fill(JSON.stringify(exampleStatementsFile()));
  await page.getByRole("button", { name: "Check", exact: true }).click();
  await expect(page.getByRole("status").filter({ hasText: "The file is valid: 6 statements for Example Ltd" })).toBeVisible();
  const preview = page.getByRole("table", { name: /Key figures/ });
  await expect(page.getByText("Compare these with the report (AUD, in thousands).")).toBeVisible();
  await expect(preview.getByRole("columnheader").nth(1)).toContainText("FY2026");
  await expect(preview.getByRole("row", { name: /Revenue/ }).getByRole("cell").first()).toHaveText("41,230");
  // WCAG A/AA (issue #107), with the preview showing.
  const results = await (await axeBuilder(page)).withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"]).analyze();
  expect(results.violations.map((v) => v.id)).toEqual([]);

  await page.getByRole("button", { name: "Import statements" }).click();
  await expect(page.getByRole("status").filter({ hasText: "Imported 6 statements for Example Ltd (ASX: ZZX)" })).toBeVisible();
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
  const drafts = page.getByRole("list", { name: "Accounts to import" }).locator(":scope > li");
  const draft = drafts.filter({ hasText: `(ASX: ${code}):` });
  await expect(draft).toContainText("From Orion connector");
  await draft.getByText("Check the figures").click();
  await expect(draft.getByRole("table", { name: /Key figures/ }).getByRole("row", { name: /Revenue/ })).toContainText("41,230");
  await draft.getByRole("button", { name: `Import ${code}`, exact: true }).click();
  await expect(draft.locator("p:not([role=status])").filter({ hasText: `${code} accounts imported.` })).toBeVisible();

  const second = drafts.filter({ hasText: `(ASX: ${other.company.code}):` });
  await second.getByRole("button", { name: `Discard ${other.company.code} accounts` }).click();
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
  const all = page.getByRole("group", { name: "Import all accounts" });
  for (const f of files) await expect(all).toContainText(`Example Ltd (ASX: ${f.company.code}): FY2026, FY2025`);
  expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(0);
  await all.getByRole("button", { name: "Import all 2" }).click();
  // The card says so where it was pressed, and the separate cards fold away.
  await expect(all.locator("p:not([role=status])").filter({ hasText: "2 sets of accounts imported." })).toBeInViewport();
  await expect(page.getByRole("list", { name: "Accounts to import" })).toBeHidden();
  await expect(all.getByRole("button", { name: "Imported" })).toBeHidden();

  // Next time the page opens, it still says what was imported.
  await page.reload();
  const done = page.getByRole("region", { name: "Imported lately" }).filter({ hasText: "Done: 2 files of accounts imported" });
  await expect(done).toContainText(files[0]!.company.code);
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
