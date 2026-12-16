import { expect, test } from "@playwright/test";
import { buildPdf } from "@/core/sources/testing/build-pdf";
import { syntheticStatement } from "@/modules/portfolio/import/fixtures/synthetic-statement";
import { syntheticNote } from "@/modules/portfolio/import/fixtures/synthetic-trade-confirmation";

// Needs the e2e database (scripts/e2e/setup-database.sh). Synthetic documents only.
test.skip(!process.env.DATABASE_URL, "No database for end-to-end tests in this environment");

test("add an account, import a contract note and a statement, see holdings", async ({ page }) => {
  const name = `E2E ${Date.now()}`;
  await page.goto("/portfolio");
  await page.getByLabel("Account name").fill(name);
  await page.getByRole("button", { name: "Add account" }).click();
  const account = page.getByRole("article", { name: new RegExp(name) });
  await expect(account).toBeVisible();

  // Contract note: preview, then confirm.
  await account.getByLabel("Document").selectOption("contract_note");
  await account.getByLabel("File").setInputFiles({ name: "note.pdf", mimeType: "application/pdf", buffer: Buffer.from(buildPdf(syntheticNote({ confirmation: String(Date.now()) }))) });
  await account.getByRole("button", { name: "Preview" }).click();
  await expect(account.getByRole("status")).toHaveText("1 new trade to import.");
  await expect(account.getByRole("table", { name: "Trades found in the file" })).toContainText("EXAMPLE MINERALS LTD");
  await account.getByRole("button", { name: "Confirm import" }).click();
  await expect(account.getByRole("status")).toHaveText("Imported 1 trade.");

  const holdings = account.getByRole("table", { name: "Holdings" });
  await expect(holdings).toContainText("XYZ");
  await expect(holdings).toContainText("120");
  await expect(holdings).toContainText("1,000.00");

  // A statement whose sell has no earlier buy: imported as printed, and the page explains why holdings cannot be worked out.
  await account.getByLabel("Document").selectOption("statement");
  await account.getByLabel("File").setInputFiles({ name: "fy.pdf", mimeType: "application/pdf", buffer: Buffer.from(buildPdf(syntheticStatement({ period: `1 JULY 2024 - 30 JUNE 2025${" ".repeat(Date.now() % 7)}` }))) });
  await account.getByRole("button", { name: "Preview" }).click();
  await expect(account.getByRole("status")).toContainText("3 new trades to import");
  await account.getByRole("button", { name: "Confirm import" }).click();
  await expect(account.getByRole("status")).toHaveText("Imported 3 trades.");
  await expect(account.getByRole("alert")).toContainText("Holdings cannot be worked out");
  await expect(account.getByRole("table", { name: "Transactions, oldest first" }).getByRole("row")).toHaveCount(5);
});
