import { axeBuilder } from "./axe";
import { expect, test } from "@playwright/test";
import postgres from "postgres";

// Needs the e2e database (scripts/e2e/setup-database.sh). Seeds made-up SEC figures for two made-up filers.
test.skip(!process.env.DATABASE_URL, "No database for end-to-end tests in this environment");

test("the US market scan screens every filer and adds one to the idea pipeline (#203)", async ({ page }) => {
  const suffix = String(Date.now()).slice(-6);
  const ticker = `MS${suffix.slice(-4)}`;
  const good = `9${suffix}1`;
  const weak = `9${suffix}2`;
  const sql = postgres(process.env.DATABASE_URL!, { max: 1 });
  try {
    await sql`insert into universe_companies (provider, cik, name, ticker, exchange, retrieved_at) values
      ('sec-edgar', ${good}, ${`Made-up Strong Margins ${suffix} Inc.`}, ${ticker}, 'Nasdaq', now()),
      ('sec-edgar', ${weak}, ${`Made-up Thin Margins ${suffix} Inc.`}, null, null, now())`;
    // The page screens the last complete calendar year (latestCompleteYear).
    const today = new Date().toISOString().slice(0, 10);
    const year = Number(today.slice(0, 4)) - (today.slice(5) >= "04-15" ? 1 : 2);
    const rows: [string, string, string, string, string][] = [
      [good, "revenue", "Revenues", `CY${year}`, "1000000000"],
      [good, "operating_income", "OperatingIncomeLoss", `CY${year}`, "300000000"],
      [weak, "revenue", "Revenues", `CY${year}`, "1000000000"],
      [weak, "operating_income", "OperatingIncomeLoss", `CY${year}`, "10000000"],
    ];
    for (const [cik, metric, concept, period, value] of rows) {
      await sql`insert into universe_figures (provider, cik, metric, concept, period, period_end, value, currency, accession, retrieved_at)
        values ('sec-edgar', ${cik}, ${metric}, ${concept}, ${period}, ${`${year}-12-31`}, ${value}, 'USD', ${`acc-${cik}`}, now())`;
    }
  } finally {
    await sql.end();
  }

  await page.goto("/research/discover");
  await page.getByRole("link", { name: "US market scan" }).click();
  await expect(page.getByRole("heading", { level: 1, name: "US market scan" })).toBeVisible();
  const form = page.getByRole("region", { name: "Rules" });
  await form.getByLabel("Figure 1").selectOption({ label: "Operating (EBIT) margin" });
  await form.getByLabel("This number 1").fill("25");
  await form.getByRole("button", { name: "Run scan" }).click();

  const results = page.getByRole("region", { name: /pass every rule/ });
  await expect(results.getByRole("columnheader", { name: "Operating (EBIT) margin at least 25%" })).toBeVisible();
  const row = results.getByRole("row", { name: new RegExp(`Made-up Strong Margins ${suffix}`) });
  await expect(row).toContainText("30.0%");
  await expect(results).not.toContainText(`Made-up Thin Margins ${suffix}`);

  const axe = await (await axeBuilder(page)).withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"]).analyze();
  expect(axe.violations.map((v) => v.id)).toEqual([]);

  await row.getByRole("button", { name: new RegExp(`Strong Margins ${suffix}`) }).click();
  await results.getByRole("button", { name: `Add ${ticker} to ideas` }).click();
  await expect(page.getByRole("status").filter({ hasText: `Added NASDAQ:${ticker} to your ideas` })).toBeVisible();
  await page.getByRole("link", { name: "See your ideas" }).click();
  const board = page.getByRole("region", { name: "Your ideas" });
  await expect(board.getByRole("link", { name: new RegExp(`NASDAQ:${ticker}`) })).toBeVisible();
  await expect(board).toContainText("Operating (EBIT) margin 30.0% (you asked for at least 25%)");

  // Adding it again is refused with the reason.
  await page.goto("/research/discover/market?field=operating_margin&op=at_least&min=0.25");
  await page.getByRole("button", { name: new RegExp(`Strong Margins ${suffix}`) }).click();
  await page.getByRole("button", { name: `Add ${ticker} to ideas` }).click();
  await expect(page.getByRole("alert").first()).toContainText("already one of your ideas");
});
