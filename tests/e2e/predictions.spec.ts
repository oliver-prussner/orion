import { axeBuilder } from "./axe";
import { expect, test } from "@playwright/test";
import postgres from "postgres";
import { exampleValuationInputs } from "@/core/valuation/example-inputs";
import { runValuation } from "@/core/valuation/inputs";
import { securityCode } from "./codes";

// Needs the e2e database (scripts/e2e/setup-database.sh). Made-up company and figures only.
test.skip(!process.env.DATABASE_URL, "No database for end-to-end tests in this environment");

test("see scored predictions on the scorecard and the security page", async ({ page }) => {
  const code = securityCode("P");
  const userId = process.env.ORION_E2E_USER_ID!;
  const sql = postgres(process.env.DATABASE_URL!, { max: 1 });
  let securityId: string;
  try {
    const [sec] = await sql<{ id: string }[]>`
      insert into securities (exchange_id, ticker, name, type, currency)
      select id, ${code}, 'Prediction Test Ltd (made-up)', 'stock', 'AUD' from exchanges where code = 'ASX' returning id`;
    securityId = sec!.id;
    const [version] = await sql<{ id: string }[]>`
      insert into valuation_versions (user_id, security_id, version_number, method, as_of, currency, base_value_per_share, low_value_per_share, high_value_per_share, inputs, outputs, data_snapshot)
      values (${userId}, ${securityId}, 1, 'dcf', '2023-01-03', 'AUD', 10, 6, 16,
        ${sql.json(JSON.parse(JSON.stringify(exampleValuationInputs)))}, ${sql.json(JSON.parse(JSON.stringify(runValuation(exampleValuationInputs))))}, ${sql.json({ source: "e2e" })}) returning id`;
    const scenarios = [
      { name: "bear", probability: "0.25", valuePerShare: "6", discountRate: "0.1", valueAtHorizon: "7.986" },
      { name: "base", probability: "0.5", valuePerShare: "10", discountRate: "0.1", valueAtHorizon: "13.31" },
      { name: "bull", probability: "0.25", valuePerShare: "16", discountRate: "0.1", valueAtHorizon: "21.296" },
    ];
    const [prediction] = await sql<{ id: string }[]>`
      insert into predictions (user_id, security_id, kind, valuation_version_id, horizon_years, made_on, known_at, resolves_on, statement, prediction, resolution_rule, risk_tier)
      values (${userId}, ${securityId}, 'scenario_probabilities', ${version!.id}, 3, '2023-01-03', '2023-01-03T00:00:00Z', '2026-01-03',
        'From valuation version 1: over 3 years, bear 25.0%, base 50.0%, bull 25.0%.',
        ${sql.json({ price: "10", currency: "AUD", scenarios })}, ${sql.json({ rule: "scenario_nearest", description: "Closest scenario." })}, 'growth') returning id`;
    await sql`
      insert into prediction_resolutions (user_id, prediction_id, resolved_on, outcome, brier_score)
      values (${userId}, ${prediction!.id}, '2026-01-02',
        ${sql.json({ closeDate: "2026-01-02", close: "13.31", currency: "AUD", shares: "1", dividends: "0", dividendsSkipped: 0, realisedValue: "13.31", realisedYearlyReturn: "0.1", nearestScenario: "base" })}, 0.375)`;
  } finally {
    await sql.end();
  }

  await page.goto("/research");
  await page.getByRole("main").getByRole("link", { name: "How good are Orion's calls?" }).click();
  await expect(page.getByRole("heading", { name: "How good are Orion's calls?", level: 1 })).toBeVisible();
  await page.getByText(/^Checked \(\d+\)$/).click();
  const row = page.getByRole("list", { name: "Checked", exact: true }).getByRole("listitem").filter({ hasText: `ASX:${code}` });
  await expect(row).toContainText("The price landed closest to the base case: 10.0% a year (13.31 on 2 Jan 2026). Score 0.375");
  // A method 1 scenario row was scored on price, so it counts as price convergence, not in the tier tables.
  const summary = page.getByRole("region", { name: "Summary" });
  await expect(summary.getByRole("definition").nth(1)).toContainText(/^0\.375\s*\d+ scored$/);
  await expect(summary.getByRole("definition").first()).toContainText("none yet");
  await expect(page.getByRole("heading", { name: "Your decisions against the market" })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Forecast figures against reported results" })).toBeVisible();
  await expect(page.getByRole("heading", { name: "What Orion has learned from its forecasts" })).toBeVisible();
  const axe = await (await axeBuilder(page)).analyze();
  expect(axe.violations).toEqual([]);

  await row.getByRole("link", { name: `ASX:${code}` }).click();
  const section = page.getByRole("region", { name: "Predictions" });
  await expect(section).toContainText("Bear 25%, base 50%, bull 25%");
  await expect(section).toContainText("Score 0.375");
});
