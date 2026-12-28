import { expect, test, type Page } from "@playwright/test";
import postgres from "postgres";
import { axeBuilder } from "./axe";
import { securityCode } from "./codes";

/** The form is folded away once there is a comparison. */
async function openForm(page: Page) {
  await page.goto("/comparisons");
  const fold = page.getByText("New comparison", { exact: true });
  await expect(page.getByLabel("Comparison name").or(fold).first()).toBeVisible();
  if (await fold.isVisible()) await fold.click();
}

async function deleteIt(page: Page) {
  await page.getByText("Delete this comparison").click();
  await page.getByRole("button", { name: "Delete comparison" }).click();
}

// Needs the e2e database (scripts/e2e/setup-database.sh), which seeds the made-up ASX codes ZZA and ZZB.
test.skip(!process.env.DATABASE_URL, "No database for end-to-end tests in this environment");

test("create a comparison, see why it cannot conclude yet, delete it", async ({ page }) => {
  const name = `E2E comparison ${Date.now()}`;
  await openForm(page);

  await page.getByLabel("Comparison name").fill(name);
  await page.getByLabel("Companies").fill("ZZA, NOPE");
  await page.getByRole("button", { name: "Create comparison" }).click();
  await expect(page.getByRole("status").filter({ hasText: "Orion does not know" })).toContainText("ASX:NOPE");

  if (!(await page.getByLabel("Companies").isVisible())) await page.getByText("New comparison", { exact: true }).click();
  await page.getByLabel("Companies").fill("ZZA, ZZB");
  await page.getByRole("button", { name: "Create comparison" }).click();
  await expect(page.getByRole("heading", { level: 1, name })).toBeVisible();
  await expect(page.getByRole("list", { name: "Companies" })).toContainText("ASX:ZZA");
  const conclusion = page.getByRole("region", { name: /Conclusion/ });
  await expect(conclusion).toContainText("Not enough evidence");
  await expect(conclusion).toContainText("No financial statements are stored yet for ASX:ZZA, ASX:ZZB.");

  await deleteIt(page);
  await expect(page).toHaveURL(/\/comparisons$/);
  await expect(page.getByRole("link", { name })).toHaveCount(0);
});

test("tick a held company, add another by code, and see them side by side", async ({ page }) => {
  const code = securityCode("CP");
  const account = `Compare ${Date.now()}`;

  // Hold 10 of a made-up company so it can be ticked.
  await page.goto("/portfolio/trades");
  await page.getByLabel("Account name").fill(account);
  await page.getByRole("button", { name: "Add account" }).click();
  const article = page.getByRole("article", { name: new RegExp(account) });
  await article.getByLabel("Type").selectOption("buy");
  await article.getByLabel("Date", { exact: true }).fill("2026-01-05");
  await article.getByLabel("ASX code").fill(code);
  await article.getByLabel("Units").fill("10");
  await article.getByLabel("Price per unit").fill("8");
  await article.getByLabel("Company name").fill("COMPARE TEST LTD");
  await article.getByRole("button", { name: "Add transaction" }).click();
  await expect(article.getByRole("table", { name: "Holdings" })).toContainText(code);

  // A close of 8.00 and a 20c dividend, 70% franked, that went ex 30 days ago: a 2.50% yield.
  const exDate = new Date(Date.now() - 30 * 86_400_000).toISOString().slice(0, 10);
  const yesterday = new Date(Date.now() - 86_400_000).toISOString().slice(0, 10);
  const sql = postgres(process.env.DATABASE_URL!, { max: 1 });
  try {
    const target = sql`select s.id from securities s join exchanges e on e.id = s.exchange_id where e.code = 'ASX' and s.ticker = ${code}`;
    await sql`insert into prices_daily (security_id, date, close, currency, provider, licence, retrieved_at) select id, ${yesterday}, 8, 'AUD', 'test', 'personal', now() from (${target}) t`;
    await sql`insert into corporate_actions (security_id, type, ex_date, amount, currency, franking_percent, provider, licence, retrieved_at)
      select id, 'dividend', ${exDate}, 0.2, 'AUD', 70, 'test', 'personal', now() from (${target}) t`;
  } finally {
    await sql.end();
  }

  const name = `Side by side ${Date.now()}`;
  await openForm(page);
  await page.getByLabel("Comparison name").fill(name);
  await page.getByRole("group", { name: "You hold" }).getByLabel(new RegExp(`^${code}`)).check();
  await page.getByLabel("Companies").fill("ZZA");
  await page.getByRole("button", { name: "Create comparison" }).click();
  await expect(page.getByRole("heading", { level: 1, name })).toBeVisible();

  const table = page.getByRole("table", { name: "Companies side by side" });
  await expect(table.getByRole("columnheader", { name: code })).toBeVisible();
  await expect(table.getByRole("columnheader", { name: "ZZA" })).toBeVisible();
  await expect(table.getByRole("row", { name: /Dividend yield/ })).toContainText("2.50%");
  // A row opens to say what is behind each company's figure.
  await table.getByRole("button", { name: "Dividend yield" }).click();
  await expect(table.getByText("0.200 AUD a share in the last 12 months, latest 70% franked.")).toBeVisible();
  await table.getByRole("button", { name: "Last price" }).click();
  await expect(table.getByText("No price stored.").first()).toBeVisible();
  await expect(table.getByText("0.200 AUD a share")).toBeHidden();
  await expect(page.getByText(/^Nothing to compare yet for quality score, opportunity score, price against value/)).toBeVisible();

  const results = await (await axeBuilder(page)).withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"]).analyze();
  expect(results.violations.map((v) => v.id)).toEqual([]);

  await deleteIt(page);
  await expect(page).toHaveURL(/\/comparisons$/);
});
