import AxeBuilder from "@axe-core/playwright";
import { expect, test } from "@playwright/test";
import { exampleStatementsFile } from "@/core/statements/fixtures/example-statements";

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
  const results = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"]).analyze();
  expect(results.violations.map((v) => v.id)).toEqual([]);

  await page.getByRole("button", { name: "Import statements" }).click();
  await expect(page.getByRole("status")).toContainText("Imported 6 statements for Example Ltd (ASX: ZZX)");
  await page.getByRole("link", { name: "Open the company" }).click();
  await expect(page).toHaveURL(/\/research\/security\/[0-9a-f-]{36}$/);
  await expect(page.getByRole("heading", { level: 1 })).toContainText("ZZX");
});
