import { axeBuilder } from "./axe";
import { expect, test } from "@playwright/test";
import postgres from "postgres";
import { securityCode } from "./codes";

// Needs the e2e database (scripts/e2e/setup-database.sh). Made-up security and prices only.
test.skip(!process.env.DATABASE_URL, "No database for end-to-end tests in this environment");

const daysAgo = (n: number) => new Date(Date.now() - n * 86_400_000).toISOString().slice(0, 10);

test("see where an account's return came from, by holding and by sector", async ({ page }) => {
  const name = `Attribution ${Date.now()}`;
  const code = securityCode("AT");

  // 100 units bought at 10.00 five days ago, with no brokerage.
  await page.goto("/portfolio/trades");
  await page.getByLabel("Account name").fill(name);
  await page.getByRole("button", { name: "Add account" }).click();
  const account = page.getByRole("article", { name: new RegExp(name) });
  await account.getByLabel("Type").selectOption("buy");
  await account.getByLabel("Date", { exact: true }).fill(daysAgo(5));
  await account.getByLabel("ASX code").fill(code);
  await account.getByLabel("Units").fill("100");
  await account.getByLabel("Price per unit").fill("10");
  await account.getByLabel("Company name").fill("ATTRIBUTION TEST LTD");
  await account.getByRole("button", { name: "Add transaction" }).click();
  await expect(account.getByRole("table", { name: "Holdings" })).toContainText(code);

  // Closes of 10.00 on the day of the buy and 12.00 yesterday: a gain of 200.00, all from the share price.
  const sql = postgres(process.env.DATABASE_URL!, { max: 1 });
  try {
    for (const [date, close] of [
      [daysAgo(5), 10],
      [daysAgo(1), 12],
    ] as const) {
      await sql`
        insert into prices_daily (security_id, date, close, currency, provider, licence, retrieved_at)
        select s.id, ${date}, ${close}, 'AUD', 'test', 'personal', now()
        from securities s join exchanges e on e.id = s.exchange_id where e.code = 'ASX' and s.ticker = ${code}`;
    }
  } finally {
    await sql.end();
  }

  await page.goto("/portfolio/performance");
  const reloaded = page.getByRole("article", { name: new RegExp(name) });
  await expect(reloaded.getByRole("heading", { name: "Where the return came from" })).toBeVisible();
  const row = reloaded.getByRole("table", { name: "Return by holding" }).getByRole("row", { name: new RegExp(code) });
  await expect(row).toContainText("100.00%");
  await expect(row).toContainText("200.00");
  // No sector set yet, and no benchmark chosen.
  await expect(reloaded.getByRole("table", { name: "Return by sector" })).toContainText("Not set");
  await expect(reloaded.getByText("Set a benchmark below to see stock selection against the market.")).toBeVisible();

  // WCAG A/AA (issue #107).
  const results = await (await axeBuilder(page)).include("[data-section=attribution]").withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"]).analyze();
  expect(results.violations.map((v) => v.id)).toEqual([]);
});
