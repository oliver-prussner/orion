import AxeBuilder from "@axe-core/playwright";
import { expect, test } from "@playwright/test";
import postgres from "postgres";
import { securityCode } from "./codes";

// Needs the e2e database (scripts/e2e/setup-database.sh). Made-up explorer and figures only.
test.skip(!process.env.DATABASE_URL, "No database for end-to-end tests in this environment");

test("cash runway: enter an Appendix 5B quarter and see runway and the dilution note", async ({ page }) => {
  const code = securityCode("R");
  const sql = postgres(process.env.DATABASE_URL!, { max: 1 });
  let securityId: string;
  try {
    const [security] = await sql<{ id: string }[]>`
      insert into securities (exchange_id, ticker, name, type, currency)
      select id, ${code}, 'Runway Test Ltd', 'stock', 'AUD' from exchanges where code = 'ASX' returning id`;
    securityId = security!.id;
  } finally {
    await sql.end();
  }

  await page.goto(`/research/security/${securityId}`);
  const section = page.getByRole("region", { name: "Cash runway and dilution" });
  await section.getByText("Add a quarter").click();
  const form = section.getByRole("form", { name: "Add a quarterly cash flow report" });
  await form.getByLabel("Quarter ended").fill("2026-09-30");
  await form.getByLabel("Cash at quarter end").fill("6000");
  await form.getByLabel("Net operating cash flow").fill("-500");
  await form.getByLabel("Net investing cash flow").fill("-1500");
  await form.getByLabel("Source", { exact: true }).fill("Appendix 5B, September 2026 quarter");
  await form.getByRole("button", { name: "Save quarter" }).click();
  await expect(form.getByRole("status")).toHaveText("Quarter saved.");

  // Burn 2,000,000 a quarter against 6,000,000 of cash.
  await expect(section.getByText("burn AUD 2,000,000, funding AUD 6,000,000, runway 3.0 quarters")).toBeVisible();
  await expect(section.getByText("Add shares on issue to the latest report to estimate dilution.")).toBeVisible();
  await expect(section.getByRole("table", { name: "Saved quarterly cash flow reports" })).toContainText("Appendix 5B, September 2026 quarter");

  const axe = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"]).analyze();
  expect(axe.violations).toEqual([]);

  // The explorer valuation form starts from this quarter: cash 6 (millions), 8m needed for four quarters, so 2 to raise.
  await page.goto(`/valuation?code=${code}&exchange=ASX`);
  await page.getByRole("navigation", { name: "Valuation method" }).getByRole("link", { name: /^Explorer/ }).click();
  const explorer = page.getByRole("form", { name: "Explorer valuation" });
  await expect(explorer.locator('[name="cash"]')).toHaveValue("6");
  await expect(explorer.locator('[name="fundingNeeded"]')).toHaveValue("2");
  await expect(explorer.locator('[name="balanceSource"]')).toHaveValue("Appendix 5B, quarter ended 2026-09-30: Appendix 5B, September 2026 quarter");
});
