import { expect, test } from "@playwright/test";
import { securityCode } from "./codes";

test.skip(!process.env.DATABASE_URL, "No database for end-to-end tests in this environment");

test("a trade goes on the second tap, not the first", async ({ page }) => {
  const name = `Delete ${Date.now()}`;
  const code = securityCode("DT");
  await page.goto("/portfolio/trades");
  await page.getByLabel("Account name").fill(name);
  await page.getByRole("button", { name: "Add account" }).click();
  const account = page.getByRole("article", { name: new RegExp(name) });
  await account.getByLabel("Type").selectOption("buy");
  await account.getByLabel("Date", { exact: true }).fill("2026-12-01");
  await account.getByLabel("ASX code").fill(code);
  await account.getByLabel("Units").fill("100");
  await account.getByLabel("Price per unit").fill("10");
  await account.getByLabel("Company name").fill("DELETE TEST LTD");
  await account.getByRole("button", { name: "Add transaction" }).click();
  await expect(account.getByRole("table", { name: "Holdings" })).toContainText(code);

  await account.getByRole("button", { name: "Delete buy on 1 Dec 2026", exact: true }).click();
  await expect(account.getByRole("table", { name: "Holdings" })).toContainText(code);
  await account.getByRole("button", { name: "Yes, delete buy on 1 Dec 2026" }).click();
  await expect(account.getByRole("button", { name: /delete buy/i })).toHaveCount(0);
});
