import { expect, test } from "@playwright/test";

// Needs the e2e database (scripts/e2e/setup-database.sh). Made-up securities only.
test.skip(!process.env.DATABASE_URL, "No database for end-to-end tests in this environment");

test("enter a capital return and a demerger by hand and see the cost base move", async ({ page }) => {
  const name = `Corporate ${Date.now()}`;
  const suffix = String(Date.now() % 1000).padStart(3, "0");
  const parent = `P${suffix}`;
  const child = `K${suffix}`;
  await page.goto("/portfolio");
  await page.getByLabel("Account name").fill(name);
  await page.getByRole("button", { name: "Add account" }).click();
  const account = page.getByRole("article", { name: new RegExp(name) });

  // Buy 400 at 10.00 = 4,000 cost.
  await account.getByLabel("Type").selectOption("buy");
  await account.getByLabel("Date", { exact: true }).fill("2025-01-02");
  await account.getByLabel("ASX code").fill(parent);
  await account.getByLabel("Units").fill("400");
  await account.getByLabel("Price per unit").fill("10");
  await account.getByLabel("Company name").fill("PARENT GROUP LTD");
  await account.getByRole("button", { name: "Add transaction" }).click();
  await expect(account.getByRole("table", { name: "Holdings" })).toContainText("4,000.00");

  // Capital return of 400: cost 3,600.
  await account.getByLabel("Type").selectOption("capital_return");
  await account.getByLabel("Payment date").fill("2025-03-01");
  await account.getByLabel("ASX code").fill(parent);
  await account.getByLabel("Amount returned").fill("400");
  await account.getByRole("button", { name: "Add transaction" }).click();
  await expect(account.getByRole("table", { name: "Holdings" })).toContainText("3,600.00");

  // Demerger: 100 new shares take 25% of the cost (900), the parent keeps 2,700.
  await account.getByLabel("Type").selectOption("demerger");
  await account.getByLabel("Implementation date").fill("2025-06-01");
  await account.getByLabel("Code held").fill(parent);
  await account.getByLabel("Code received").fill(child);
  await account.getByLabel("Units received").fill("100");
  await account.getByLabel("Cost base moved %").fill("25");
  await account.getByLabel("Company name received").fill("KID HOLDINGS LTD");
  await account.getByRole("button", { name: "Add transaction" }).click();
  const holdings = account.getByRole("table", { name: "Holdings" });
  await expect(holdings.getByRole("row", { name: new RegExp(parent) })).toContainText("2,700.00");
  await expect(holdings.getByRole("row", { name: new RegExp(child) })).toContainText("900.00");
  await expect(account.getByRole("table", { name: "Transactions, oldest first" })).toContainText(/capital return/i);
});
