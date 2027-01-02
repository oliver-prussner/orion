import { expect, test } from "@playwright/test";
import { buildPdf } from "@/core/sources/testing/build-pdf";
import { syntheticHoldingsCsv } from "@/modules/portfolio/import/fixtures/synthetic-holdings";
import { syntheticStatement } from "@/modules/portfolio/import/fixtures/synthetic-statement";
import { syntheticNote } from "@/modules/portfolio/import/fixtures/synthetic-trade-confirmation";
import { securityCode } from "./codes";
import { addAccount, openByHand, openImport } from "./trades-form";

// Needs the e2e database (scripts/e2e/setup-database.sh). Synthetic documents only.
test.skip(!process.env.DATABASE_URL, "No database for end-to-end tests in this environment");

test("add an account, import a contract note and a statement, see holdings", async ({ page }) => {
  const name = `E2E ${Date.now()}`;
  const account = await addAccount(page, name);
  await openImport(account);

  // Contract note: preview, then confirm.
  await account.getByLabel("Document").selectOption("contract_note");
  await account.getByLabel("File").setInputFiles({ name: "note.pdf", mimeType: "application/pdf", buffer: Buffer.from(buildPdf(syntheticNote({ confirmation: String(Date.now()) }))) });
  await account.getByRole("button", { name: "Preview" }).click();
  await expect(account.getByRole("status")).toHaveText("1 new trade to import.");
  await expect(account.getByRole("table", { name: "Trades found in the file" })).toContainText("Example Minerals Ltd");
  await account.getByRole("button", { name: "Confirm import" }).click();
  await expect(account.getByRole("status")).toHaveText("Imported 1 trade.");

  const holdings = account.getByRole("table", { name: "Holdings" });
  await expect(holdings).toContainText("XYZ");
  await expect(holdings).toContainText("120");
  await expect(holdings).toContainText("$1,000.00");

  // No prices are stored in the test database: values and returns say so instead of guessing.
  await page.goto("/portfolio");
  await expect(page.getByRole("list", { name: "What you own" }).getByRole("listitem").filter({ hasText: "XYZ" })).toContainText("No price yet");
  await expect(page.getByRole("region", { name: "Health check" })).toBeVisible();
  await page.getByRole("link", { name: "How you're doing" }).click();
  const returns = page.getByRole("article", { name });
  await expect(returns.getByText(/Returns need a closing price for every holding/)).toBeVisible();
  await page.goto("/portfolio/trades");
  await openImport(account);

  // A statement whose sell has no earlier buy: imported as printed, and the page explains why holdings cannot be worked out.
  await account.getByLabel("Document").selectOption("statement");
  await account.getByLabel("File").setInputFiles({ name: "fy.pdf", mimeType: "application/pdf", buffer: Buffer.from(buildPdf(syntheticStatement({ period: `1 JULY 2024 - 30 JUNE 2025${" ".repeat(Date.now() % 7)}` }))) });
  await account.getByRole("button", { name: "Preview" }).click();
  await expect(account.getByRole("status")).toContainText("3 new trades to import");
  await account.getByRole("button", { name: "Confirm import" }).click();
  await expect(account.getByRole("status")).toHaveText("Imported 3 trades.");
  await expect(account.getByRole("alert")).toContainText("Holdings cannot be worked out");
  await expect(account.getByRole("list", { name: "Trades, newest first" }).getByRole("listitem")).toHaveCount(4);

  // Enter the earlier ABC buy by hand; the ledger then works out again.
  await openByHand(account);
  await account.getByLabel("Type").selectOption("buy");
  await account.getByLabel("Date", { exact: true }).fill("2024-08-01");
  await account.getByLabel("ASX code").fill("ABC");
  await account.getByLabel("Units").fill("10");
  await account.getByLabel("Price per unit").fill("0.40");
  await account.getByRole("button", { name: "Add transaction" }).click();
  await expect(account.getByRole("alert")).toHaveCount(0);
  await expect(account.getByRole("list", { name: "Trades, newest first" }).getByRole("listitem")).toHaveCount(5);

  // Compare with a CommSec holdings download: XYZ matches (50 + 1,000 + 120); ABC was sold in Orion but is still listed at the "broker".
  await account.getByRole("heading", { name: "Check against CommSec" }).click();
  await account.getByLabel("CommSec holdings CSV").setInputFiles({ name: "holdings.csv", mimeType: "text/csv", buffer: Buffer.from(syntheticHoldingsCsv()) });
  await account.getByRole("button", { name: "Check holdings" }).click();
  await expect(account.getByText("1 holding differs from CommSec as of 30 June 2025.")).toBeVisible();
  const compared = account.getByRole("table", { name: "Holdings compared with CommSec" });
  await expect(compared.getByRole("row", { name: /XYZ/ })).toContainText("Matches");
  await expect(compared.getByRole("row", { name: /ABC/ })).toContainText("Only at CommSec");

  // The ABC sell (bought 2024-08-01 at 0.40, sold 2025-01-15 for 5.00 less 4.99 brokerage) is a short-term loss in FY2025.
  await page.goto("/portfolio/performance");
  const years = returns.getByRole("table", { name: "Realised gains and income by financial year" });
  await expect(years.getByRole("row", { name: /FY2025/ })).toBeVisible();

  // Choose a benchmark for beta and tracking error; an unknown code needs its name.
  const code = securityCode("H");
  await returns.getByText("Add another index fund", { exact: true }).click();
  await returns.getByLabel("Benchmark code").fill(code);
  await returns.getByRole("button", { name: "Save benchmark" }).click();
  await expect(returns.getByText(/is not in Orion yet/)).toBeVisible();
  // The form clears after each save, so enter the code again with the name.
  await returns.getByLabel("Benchmark code").fill(code);
  await returns.getByLabel("Benchmark name").fill("EXAMPLE 200 ETF");
  await returns.getByRole("button", { name: "Save benchmark" }).click();
  await expect(returns.getByText(`Benchmark set to ${code}.`)).toBeVisible();
});

test("weighted classifications: add one, set targets, remove it (issue #240)", async ({ page }) => {
  await page.goto("/portfolio/classifications");
  const name = `Region ${Date.now()}`;
  const adding = page.locator("details", { hasText: "Add a way to group" });
  if ((await adding.getAttribute("open")) === null) await adding.locator("summary").click();
  const add = page.getByRole("form", { name: "Add a way to group" });
  await add.getByLabel("Name").fill(name);
  await add.getByLabel("Groups, separated by commas").fill("Australia, Overseas");
  await add.getByRole("button", { name: "Add it" }).click();
  await expect(page.getByRole("heading", { name, level: 2 })).toBeVisible();

  const group = page.getByRole("region", { name });
  await group.getByText("Set your targets").click();
  const targets = page.getByRole("form", { name: `Targets for ${name}` });
  await targets.getByLabel("Australia").fill("60");
  await targets.getByLabel("Overseas").fill("50");
  await targets.getByRole("button", { name: "Save targets" }).click();
  await expect(targets.getByRole("status")).toHaveText("The targets add up to more than 100%.");
  await targets.getByLabel("Overseas").fill("40");
  await targets.getByRole("button", { name: "Save targets" }).click();
  await expect(targets.getByRole("status")).toHaveText("Targets saved.");

  const remove = page.getByRole("form", { name: `Remove ${name}` });
  await group.locator("summary", { hasText: `Remove ${name}` }).click();
  await remove.getByRole("button", { name: "Remove for good" }).click();
  await expect(page.getByRole("heading", { name, level: 2 })).toHaveCount(0);
});
