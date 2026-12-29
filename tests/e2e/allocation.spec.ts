import { axeBuilder } from "./axe";
import { expect, test, type Locator } from "@playwright/test";
import postgres from "postgres";

// Needs the e2e database (scripts/e2e/setup-database.sh). Made-up securities and prices only.
test.skip(!process.env.DATABASE_URL, "No database for end-to-end tests in this environment");

async function buy(account: Locator, code: string, company: string) {
  await account.getByLabel("Type").selectOption("buy");
  await account.getByLabel("Date", { exact: true }).fill("2025-01-02");
  await account.getByLabel("ASX code").fill(code);
  await account.getByLabel("Units").fill("100");
  await account.getByLabel("Price per unit").fill("10");
  await account.getByLabel("Company name").fill(company);
  await account.getByRole("button", { name: "Add transaction" }).click();
  await expect(account.getByRole("table", { name: "Holdings" })).toContainText(code);
}

test("allocation and concentration of priced holdings", async ({ page }) => {
  const name = `Allocation ${Date.now()}`;
  const stamp = String(Date.now()).slice(-4);
  const [big, small, unpriced] = [`A${stamp}`, `B${stamp}`, `C${stamp}`];

  await page.goto("/portfolio/trades");
  await page.getByLabel("Account name").fill(name);
  await page.getByRole("button", { name: "Add account" }).click();
  const account = page.getByRole("article", { name: new RegExp(name) });
  await buy(account, big, "ALLOC BIG LTD");
  await buy(account, small, "ALLOC SMALL LTD");
  await buy(account, unpriced, "ALLOC UNPRICED LTD");

  // Closes: 30.00 and 10.00, so 3,000.00 and 1,000.00; the third has no price.
  const yesterday = new Date(Date.now() - 86_400_000).toISOString().slice(0, 10);
  const sql = postgres(process.env.DATABASE_URL!, { max: 1 });
  try {
    for (const [code, close] of [
      [big, 30],
      [small, 10],
    ] as const) {
      await sql`
        insert into prices_daily (security_id, date, close, currency, provider, licence, retrieved_at)
        select s.id, ${yesterday}, ${close}, 'AUD', 'test', 'personal', now()
        from securities s join exchanges e on e.id = s.exchange_id where e.code = 'ASX' and s.ticker = ${code}`;
    }
  } finally {
    await sql.end();
  }

  await page.goto("/portfolio");
  await page.getByRole("main").getByRole("link", { name: "Where your money sits" }).click();
  await expect(page.getByRole("heading", { level: 1, name: "Where your money sits" })).toBeVisible();
  const section = page.getByRole("article", { name: new RegExp(name) });
  await expect(section).toContainText(`Left out because they have no recent price: ${unpriced}`);

  // Weights 0.75 and 0.25: HHI 0.625, effective holdings 1/0.625 = 1.6.
  const largest = section.getByText("Largest holding", { exact: true }).locator("..");
  await expect(largest).toContainText("75.0%");
  await expect(largest).toContainText(big);
  await expect(section.getByText("Five largest").locator("..")).toContainText("100.0%");
  await expect(section.getByText("Spreads risk like").locator("..")).toContainText("1.6");

  const group = section.getByRole("group", { name: `Group ${name} by` });
  const show = async (label: string) => {
    await group.getByText(label, { exact: true }).click();
    return section.getByRole("list", { name: `By ${label.toLowerCase()}`, exact: true }).getByRole("listitem");
  };
  const byHolding = section.getByRole("list", { name: "By holding" }).getByRole("listitem");
  await expect(byHolding.filter({ hasText: big })).toContainText("$3,000");
  await expect(byHolding.filter({ hasText: small })).toContainText("25.0%");
  await expect(await show("Market")).toContainText("Australia");
  await expect(await show("Currency")).toContainText("AUD");

  // Sectors are set by hand; unset ones are asked for.
  await expect(await show("Sector")).toContainText("Sector not set");
  await expect(section.getByRole("heading", { name: "2 companies need a sector" })).toBeVisible();
  await section.getByRole("combobox", { name: `Sector of ${big}` }).selectOption("Materials");
  await section.getByRole("button", { name: `Save sector of ${big}` }).click();
  const sectors = await show("Sector");
  await expect(sectors.filter({ hasText: "Materials" })).toContainText("75.0%");
  await expect(sectors.filter({ hasText: "Sector not set" })).toContainText("25.0%");

  // WCAG A/AA (issue #107).
  const results = await (await axeBuilder(page)).withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"]).analyze();
  expect(results.violations.map((v) => v.id)).toEqual([]);
});
