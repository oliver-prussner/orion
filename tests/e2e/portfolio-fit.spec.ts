import { axeBuilder } from "./axe";
import { expect, test } from "@playwright/test";
import { securityCode } from "./codes";
import { addAccount, openByHand } from "./trades-form";

// Needs the e2e database (scripts/e2e/setup-database.sh). Made-up securities only.
test.skip(!process.env.DATABASE_URL, "No database for end-to-end tests in this environment");

test("what if I add this: weights, exposures and policy before and after", async ({ page }) => {
  const name = `Fit ${Date.now()}`;
  const code = securityCode("F");
  const account = await addAccount(page, name);
  await openByHand(account);
  await account.getByLabel("Type").selectOption("buy");
  await account.getByLabel("Date", { exact: true }).fill("2025-01-02");
  await account.getByLabel("ASX code").fill(code);
  await account.getByLabel("Units").fill("10");
  await account.getByLabel("Price per unit").fill("5");
  await account.getByLabel("Company name").fill("FIT EXAMPLE LTD");
  await account.getByRole("button", { name: "Add transaction" }).click();
  await expect(account.getByRole("table", { name: "Holdings" })).toContainText(code);

  await page.goto("/portfolio");
  await page.getByRole("main").getByRole("link", { name: "What if I buy this?" }).click();
  const form = page.getByRole("form", { name: "Try a purchase" });
  await form.getByLabel("Code").fill("ZZZZZZ");
  await form.getByLabel("Amount to add").fill("1000");
  await form.getByRole("button", { name: "Check" }).click();
  await expect(page.getByText("ZZZZZZ on ASX is not in Orion yet.")).toBeVisible();

  await form.getByLabel("Code").fill(code);
  await form.getByLabel("Amount to add").fill("");
  await form.getByRole("button", { name: "Check" }).click();
  await expect(page.getByRole("heading", { name: "How much fits" })).toBeVisible();
  await expect(page.getByRole("list", { name: "What each limit leaves" })).toContainText(code);
  await expect(page.getByRole("heading", { name: /^Adding/ })).toHaveCount(0);

  await form.getByLabel("Amount to add").fill("1,000");
  await form.getByRole("button", { name: "Check" }).click();
  await expect(page.getByText(/plain number above zero/)).toBeVisible();

  await form.getByLabel("Amount to add").fill("1000");
  await form.getByRole("button", { name: "Check" }).click();
  await expect(page.getByRole("heading", { name: `Adding $1,000.00 of ${code}` })).toBeVisible();
  const shares = page.getByRole("list", { name: "Share of your portfolio, before and after" }).getByRole("listitem");
  await expect(shares.filter({ hasText: code })).toBeVisible();
  await expect(shares.filter({ hasText: "Australia" })).toBeVisible();
  await expect(page.getByText(`Not known yet. ${code} needs a valuation`)).toBeVisible();

  const axe = await (await axeBuilder(page)).withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"]).analyze();
  expect(axe.violations).toEqual([]);
});
