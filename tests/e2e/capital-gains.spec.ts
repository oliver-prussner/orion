import { axeBuilder } from "./axe";
import { expect, test } from "@playwright/test";
import postgres from "postgres";
import { securityCode } from "./codes";
import { addAccount, openByHand } from "./trades-form";

// Needs the e2e database (scripts/e2e/setup-database.sh). Made-up security and trades only.
test.skip(!process.env.DATABASE_URL, "No database for end-to-end tests in this environment");

const daysAgo = (n: number) => new Date(Date.now() - n * 86_400_000).toISOString().slice(0, 10);

test("see capital gains by financial year and parcels nearing the 12-month discount", async ({ page }) => {
  const name = `CGT ${Date.now()}`;
  const code = securityCode("CG");

  const account = await addAccount(page, name);
  await openByHand(account);
  const trade = async (type: "buy" | "sell", date: string, units: string, price: string, company?: string) => {
    await account.getByLabel("Type").selectOption(type);
    await account.getByLabel("Date", { exact: true }).fill(date);
    await account.getByLabel("ASX code").fill(code);
    await account.getByLabel("Units").fill(units);
    await account.getByLabel("Price per unit").fill(price);
    if (company) await account.getByLabel("Company name").fill(company);
    await account.getByRole("button", { name: "Add transaction" }).click();
  };
  // A refused entry keeps what was typed, the type included; a saved one starts account.
  await trade("sell", "2024-01-10", "100", "10");
  await expect(account.getByText(`${code} is not in Orion yet`)).toBeVisible();
  await expect(account.getByLabel("Type")).toHaveValue("sell");
  await expect(account.getByLabel("ASX code")).toHaveValue(code);
  await expect(account.getByLabel("Units")).toHaveValue("100");
  // So does a press with no signal, which used to replace the whole screen.
  await page.context().setOffline(true);
  await account.getByRole("button", { name: "Add transaction" }).click();
  await expect(account.getByText("You're offline, so nothing was sent.")).toBeVisible();
  await expect(account.getByLabel("ASX code")).toHaveValue(code);
  await page.context().setOffline(false);
  // 100 bought on 2024-01-10, 40 sold on 2025-03-03 at 12: an 80 gain, held over 12 months (FY2025).
  await trade("buy", "2024-01-10", "100", "10", "CAPITAL GAINS TEST LTD");
  await expect(account.getByRole("table", { name: "Holdings" })).toContainText(code);
  await expect(account.getByLabel("Units")).toHaveValue("");
  await trade("sell", "2025-03-03", "40", "12");
  await expect(account.getByLabel("Type")).toHaveValue("buy");
  await expect(account.getByRole("list", { name: "Trades, newest first" }).getByRole("listitem")).toHaveCount(2);
  // 10 more bought 330 days ago: qualify for the discount in 36 days.
  await trade("buy", daysAgo(330), "10", "10");
  await expect(account.getByRole("list", { name: "Trades, newest first" }).getByRole("listitem")).toHaveCount(3);

  await page.goto("/portfolio");
  await page.getByRole("link", { name: /^Capital gains/ }).click();
  await expect(page.getByRole("heading", { level: 1, name: "Capital gains" })).toBeVisible();
  await expect(page.getByRole("note")).toContainText("not tax advice");
  // The year switch only shows once there are sales in more than one year, so wait for the figures first.
  await expect(page.getByRole("heading", { name: "Worth waiting for" })).toBeVisible();
  const year = page.getByRole("group", { name: "Financial year" });
  if (await year.count()) await year.getByText("FY2025").click();
  const sale = page.getByRole("table", { name: "Sales in FY2025" }).getByRole("row", { name: new RegExp(code) });
  await expect(sale).toContainText("$80");
  const nearing = page.getByRole("list", { name: "Nearing the 12-month discount" }).getByRole("listitem").filter({ hasText: code });
  await expect(nearing).toContainText("days to go");
  await expect(nearing).toContainText("10 units");

  // WCAG A/AA (issue #107).
  const results = await (await axeBuilder(page)).withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"]).analyze();
  expect(results.violations.map((v) => v.id)).toEqual([]);

  // "What if I sell this?" (D-201) at $12: 60 old and 10 new shares that cost $10 each.
  const sql = postgres(process.env.DATABASE_URL!, { max: 1 });
  await sql`insert into prices_daily (security_id, date, close, currency, provider, licence, retrieved_at) select id, ${daysAgo(1)}, 12, 'AUD', 'test', 'personal', now() from securities where ticker = ${code}`;
  await sql.end();
  await page.goto("/portfolio/sell");
  const form = page.getByRole("form", { name: "Try a sale" });
  await form.getByLabel("What you hold").selectOption(`ASX:${code}`);
  await form.getByRole("button", { name: "Check" }).click();
  await expect(page.getByText(`Selling all 70 ${code} would bring in about $840, a gain of $140.`)).toBeVisible();
  await expect(page.getByRole("list", { name: "Tax on this sale" })).toContainText("$120 of gain is on shares past 12 months");
  await expect(form.getByLabel("What you hold")).toHaveValue(`ASX:${code}`);
  const sell = await (await axeBuilder(page)).withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"]).analyze();
  expect(sell.violations.map((v) => v.id)).toEqual([]);
  await form.getByLabel("Shares to sell").fill("71");
  await form.getByRole("button", { name: "Check" }).click();
  await expect(page.getByText(`holds 70 ${code}. Enter that many or fewer.`)).toBeVisible();

  // A fresh trade with no reasons written down is named on the scorecard, and opens the decision form filled in (D-203).
  const fresh = daysAgo(0) < "2026-12-20" ? "2026-12-20" : daysAgo(1);
  await page.goto("/portfolio/trades");
  await openByHand(account);
  await account.getByLabel("Type").selectOption("buy");
  await account.getByLabel("Date", { exact: true }).fill(fresh);
  await account.getByLabel("ASX code").fill(code);
  await account.getByLabel("Units").fill("5");
  await account.getByLabel("Price per unit").fill("12");
  await account.getByRole("button", { name: "Add transaction" }).click();
  await expect(account.getByRole("list", { name: "Trades, newest first" }).getByRole("listitem")).toHaveCount(4);
  await page.goto("/research/proof-gate");
  await page.getByRole("link", { name: new RegExp(`^${code} bought`) }).click();
  await expect(page.getByLabel("Decided on")).toHaveValue(fresh);
  await expect(page.locator("#record-decision select[name=action]")).toHaveValue("buy");
  await expect(page.getByLabel("Reasons", { exact: true })).toBeVisible();
});
