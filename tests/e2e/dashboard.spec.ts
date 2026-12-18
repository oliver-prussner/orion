import { expect, test } from "@playwright/test";

// Needs the e2e database (scripts/e2e/setup-database.sh). Made-up data only.
test.skip(!process.env.DATABASE_URL, "No database for end-to-end tests in this environment");

test("dashboard summarises a new holding and shows pending states where prices are missing", async ({ page }) => {
  const name = `E2E dashboard ${Date.now()}`;
  await page.goto("/portfolio");
  await page.getByLabel("Account name").fill(name);
  await page.getByRole("button", { name: "Add account" }).click();
  const account = page.getByRole("article", { name: new RegExp(name) });
  await account.getByLabel("Type").selectOption("buy");
  await account.getByLabel("Date", { exact: true }).fill("2026-07-01");
  await account.getByLabel("ASX code").fill("DSH");
  await account.getByLabel("Company name").first().fill("Dashboard Test Holdings");
  await account.getByLabel("Units").fill("1000000");
  await account.getByLabel("Price per unit").fill("100");
  await account.getByRole("button", { name: "Add transaction" }).click();
  await expect(account.getByRole("table", { name: "Holdings" })).toContainText("DSH");

  await page.goto("/");
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Dashboard");
  const portfolio = page.getByRole("region", { name: "Portfolio" });
  const largest = portfolio.getByRole("table", { name: "Largest holdings" });
  await expect(largest.getByRole("row", { name: /DSH/ })).toContainText("Pending");
  await expect(page.getByRole("region", { name: "Needs attention" })).toContainText(/No price yet for .*DSH/);
  await expect(page.getByRole("region", { name: "Research" })).toContainText(/holdings? (has|have) no published research|No research yet/);
  await expect(page.getByRole("region", { name: "Valuation gaps" })).toContainText(/No valuations saved yet|Margin of safety/);
  await expect(page.getByRole("region", { name: "Watchlist moves" })).toBeVisible();
});
