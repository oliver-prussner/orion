import { axeBuilder } from "./axe";
import { expect, test } from "@playwright/test";
import postgres from "postgres";
import { securityCode } from "./codes";

// Needs the e2e database (scripts/e2e/setup-database.sh). Made-up security and price only.
test.skip(!process.env.DATABASE_URL, "No database for end-to-end tests in this environment");

test("stress test a holding with preset and custom scenarios", async ({ page }) => {
  const name = `Stress ${Date.now()}`;
  const code = securityCode("X");

  // 100 units bought at 10.00.
  await page.goto("/portfolio/trades");
  await page.getByLabel("Account name").fill(name);
  await page.getByRole("button", { name: "Add account" }).click();
  const holdingsAccount = page.getByRole("article", { name: new RegExp(name) });
  await holdingsAccount.getByLabel("Type").selectOption("buy");
  await holdingsAccount.getByLabel("Date", { exact: true }).fill("2025-01-02");
  await holdingsAccount.getByLabel("ASX code").fill(code);
  await holdingsAccount.getByLabel("Units").fill("100");
  await holdingsAccount.getByLabel("Price per unit").fill("10");
  await holdingsAccount.getByLabel("Company name").fill("STRESS TEST LTD");
  await holdingsAccount.getByRole("button", { name: "Add transaction" }).click();
  await expect(holdingsAccount.getByRole("table", { name: "Holdings" })).toContainText(code);

  // Yesterday's close of 20.00: worth 2,000.00 today.
  const yesterday = new Date(Date.now() - 86_400_000).toISOString().slice(0, 10);
  const sql = postgres(process.env.DATABASE_URL!, { max: 1 });
  try {
    await sql`
      insert into prices_daily (security_id, date, close, currency, provider, licence, retrieved_at)
      select s.id, ${yesterday}, 20, 'AUD', 'test', 'personal', now()
      from securities s join exchanges e on e.id = s.exchange_id where e.code = 'ASX' and s.ticker = ${code}`;
  } finally {
    await sql.end();
  }

  await page.goto("/portfolio");
  await page.getByRole("main").getByRole("link", { name: "Stress test" }).click();
  await expect(page.getByRole("heading", { level: 1, name: "Stress test" })).toBeVisible();
  const account = page.getByRole("article", { name: new RegExp(name) });
  await expect(account.getByRole("table", { name: "By market" })).toContainText("Australia");
  await expect(account.getByRole("table", { name: "By market" })).toContainText("100.0%");

  const scenarios = account.getByRole("table", { name: `Value of ${name} under each scenario` });
  await expect(scenarios.getByRole("row", { name: /Today/ })).toContainText("2,000.00");
  await expect(scenarios.getByRole("row", { name: /Shares fall 20%/ })).toContainText("1,600.00");
  await expect(scenarios.getByRole("row", { name: /Shares fall 20%/ })).toContainText("-400.00");
  await expect(scenarios.getByRole("row", { name: /Severe fall of 40%/ })).toContainText("-40.00%");
  // An Australian dollar holding does not move with the Australian dollar.
  await expect(scenarios.getByRole("row", { name: /Australian dollar rises 15%/ })).toContainText("0.00%");

  await scenarios.getByRole("link", { name: "Australian shares fall 25%" }).click();
  const detail = page.getByRole("article", { name: new RegExp(name) }).getByRole("table", { name: "Each holding under Australian shares fall 25%" });
  await expect(detail.getByRole("row", { name: new RegExp(code) })).toContainText("-25.00%");
  await expect(detail.getByRole("row", { name: new RegExp(code) })).toContainText("1,500.00");
  await expect(detail.getByRole("row", { name: new RegExp(code) })).toContainText("Australia");
  await expect(page.getByRole("article", { name: new RegExp(name) })).toContainText(`Most of the fall comes from ${code} (100%).`);
  await expect(account.getByRole("table", { name: "By sector" })).toContainText("100.0%");
  await expect(account.getByRole("table", { name: "By linked commodity or rate" })).toContainText("Not linked");
  // Gold falls 25%: nothing is linked to gold, so the effect is not known (not "0%").
  await expect(scenarios.getByRole("row", { name: /Gold falls 25%/ })).toContainText("Not known: no holding linked");
  await expect(page.getByRole("heading", { level: 2, name: "Holdings that move together" })).toBeVisible();

  // Your own moves: Australian shares down 10%.
  const form = page.getByRole("article", { name: new RegExp(name) }).getByRole("form", { name: "Try your own moves" });
  await form.getByLabel("Australian shares (%)").fill("-10");
  await form.getByRole("button", { name: "Run scenario" }).click();
  const custom = page.getByRole("article", { name: new RegExp(name) }).getByRole("table", { name: "Each holding under Your scenario" });
  await expect(custom.getByRole("row", { name: new RegExp(code) })).toContainText("1,800.00");

  // Invalid input is refused with a message.
  const formAgain = page.getByRole("article", { name: new RegExp(name) }).getByRole("form", { name: "Try your own moves" });
  await formAgain.getByLabel("Australian shares (%)").fill("-150");
  await formAgain.getByRole("button", { name: "Run scenario" }).click();
  await expect(page.getByRole("article", { name: new RegExp(name) }).getByRole("alert")).toContainText("between -100 and 500");

  // WCAG A/AA (issue #107).
  const results = await (await axeBuilder(page)).withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"]).analyze();
  expect(results.violations.map((v) => v.id)).toEqual([]);
});
