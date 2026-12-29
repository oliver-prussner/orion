import { axeBuilder } from "./axe";
import { expect, test } from "@playwright/test";
import postgres from "postgres";
import { securityCode } from "./codes";

// Needs the e2e database (scripts/e2e/setup-database.sh). Made-up security, price and dividend only.
test.skip(!process.env.DATABASE_URL, "No database for end-to-end tests in this environment");

const daysFromNow = (n: number) => new Date(Date.now() + n * 86_400_000).toISOString().slice(0, 10);

test("see dividends expected over the next 12 months, with franking and yields", async ({ page }) => {
  const name = `Income ${Date.now()}`;
  const code = securityCode("IN");

  // 100 units bought at 10.00.
  await page.goto("/portfolio/trades");
  await page.getByLabel("Account name").fill(name);
  await page.getByRole("button", { name: "Add account" }).click();
  const account = page.getByRole("article", { name: new RegExp(name) });
  await account.getByLabel("Type").selectOption("buy");
  await account.getByLabel("Date", { exact: true }).fill(daysFromNow(-10));
  await account.getByLabel("ASX code").fill(code);
  await account.getByLabel("Units").fill("100");
  await account.getByLabel("Price per unit").fill("10");
  await account.getByLabel("Company name").fill("INCOME TEST LTD");
  await account.getByRole("button", { name: "Add transaction" }).click();
  await expect(account.getByRole("table", { name: "Holdings" })).toContainText(code);

  // A close of 12.50 and a declared 50c fully franked dividend: 50.00 cash, 21.43 franking, 4% yield, 5% on cost.
  const sql = postgres(process.env.DATABASE_URL!, { max: 1 });
  try {
    await sql`
      insert into prices_daily (security_id, date, close, currency, provider, licence, retrieved_at)
      select s.id, ${daysFromNow(-1)}, 12.5, 'AUD', 'test', 'personal', now()
      from securities s join exchanges e on e.id = s.exchange_id where e.code = 'ASX' and s.ticker = ${code}`;
    await sql`
      insert into corporate_actions (security_id, type, ex_date, pay_date, amount, currency, franking_percent, provider, licence, retrieved_at)
      select s.id, 'dividend', ${daysFromNow(20)}, ${daysFromNow(40)}, 0.5, 'AUD', 100, 'eodhd', 'personal', now()
      from securities s join exchanges e on e.id = s.exchange_id where e.code = 'ASX' and s.ticker = ${code}`;
  } finally {
    await sql.end();
  }

  await page.goto("/portfolio");
  await page.getByRole("main").getByRole("link", { name: "Dividends" }).click();
  await expect(page.getByRole("heading", { level: 1, name: "Dividends" })).toBeVisible();
  // The e2e account may hold other tests' shares, so pick the month this one pays in.
  const pays = new Date(`${daysFromNow(40)}T00:00:00Z`).toLocaleDateString("en-AU", { month: "long", year: "numeric", timeZone: "UTC" });
  const calendar = page.getByRole("group", { name: "Income calendar" });
  await expect(calendar.getByRole("button")).toHaveCount(13);
  await calendar.getByRole("button", { name: new RegExp(`^${pays}`) }).click();
  const payment = page.getByRole("list", { name: `Payments in ${pays}` }).getByRole("listitem").filter({ hasText: code });
  await expect(payment).toContainText("$50.00");
  await expect(payment).toContainText("Franking credit $21.43");
  await expect(payment).toContainText("Declared, EODHD");
  const holding = page.getByRole("table", { name: "Income by holding" }).getByRole("row", { name: new RegExp(code) });
  await expect(holding).toContainText("4.00%");
  await expect(holding).toContainText("5.71%");
  await expect(holding).toContainText("5.00%");

  // WCAG A/AA (issue #107).
  const results = await (await axeBuilder(page)).withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"]).analyze();
  expect(results.violations.map((v) => v.id)).toEqual([]);
});

test("record dividends the ledger is missing with one button", async ({ page }) => {
  const name = `Missing ${Date.now()}`;
  const code = securityCode("MD");
  await page.setViewportSize({ width: 390, height: 664 });
  await page.goto("/portfolio/trades");
  await page.getByLabel("Account name").fill(name);
  await page.getByRole("button", { name: "Add account" }).click();
  const account = page.getByRole("article", { name: new RegExp(name) });
  await account.getByLabel("Type").selectOption("buy");
  await account.getByLabel("Date", { exact: true }).fill(daysFromNow(-200));
  await account.getByLabel("ASX code").fill(code);
  await account.getByLabel("Units").fill("100");
  await account.getByLabel("Price per unit").fill("10");
  await account.getByLabel("Company name").fill("MISSING DIVIDEND LTD");
  await account.getByRole("button", { name: "Add transaction" }).click();
  await expect(account.getByRole("table", { name: "Holdings" })).toContainText(code);

  // Two dividends paid since: 50c and 20c on 100 units. Only the first is kept ticked.
  const sql = postgres(process.env.DATABASE_URL!, { max: 1 });
  try {
    await sql`
      insert into corporate_actions (security_id, type, ex_date, pay_date, amount, currency, franking_percent, provider, licence, retrieved_at)
      select s.id, 'dividend', d.ex::date, d.pay::date, d.amount::numeric, 'AUD', 100, 'eodhd', 'personal', now()
      from securities s join exchanges e on e.id = s.exchange_id
      cross join (values (${daysFromNow(-150)}, ${daysFromNow(-130)}, '0.5'), (${daysFromNow(-90)}, ${daysFromNow(-70)}, '0.2')) as d(ex, pay, amount)
      where e.code = 'ASX' and s.ticker = ${code}`;
  } finally {
    await sql.end();
  }

  await page.goto("/portfolio/income");
  const form = page.getByRole("form", { name: "Record dividends" });
  await expect(form.getByRole("checkbox", { name: new RegExp(`${code} ?AUD 50\\.00`) })).toBeChecked();
  await form.getByRole("checkbox", { name: new RegExp(`${code} ?AUD 20\\.00`) }).uncheck();
  const results = await (await axeBuilder(page)).include('section[aria-labelledby="missing-dividends"]').withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"]).analyze();
  expect(results.violations.map((v) => v.id)).toEqual([]);
  await form.getByRole("button", { name: "Add the ticked dividends" }).click();
  const done = page.getByRole("status").filter({ hasText: "recorded this week" });
  await expect(done).toBeInViewport();
  await expect(form.getByRole("checkbox", { name: new RegExp(`${code} ?AUD 50\\.00`) })).toHaveCount(0);
  await expect(form.getByRole("checkbox", { name: new RegExp(`${code} ?AUD 20\\.00`) })).toBeVisible();
});
