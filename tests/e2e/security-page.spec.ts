import { axeBuilder } from "./axe";
import { expect, test } from "@playwright/test";
import postgres from "postgres";
import { securityCode } from "./codes";

// Needs the e2e database (scripts/e2e/setup-database.sh). Made-up security and prices only.
test.skip(!process.env.DATABASE_URL, "No database for end-to-end tests in this environment");

const isoDaysAgo = (days: number) => new Date(Date.now() - days * 86_400_000).toISOString().slice(0, 10);

test("security page shows key facts, price changes and a chart", async ({ page }) => {
  const code = securityCode("G");
  const sql = postgres(process.env.DATABASE_URL!, { max: 1 });
  let id: string;
  try {
    const [row] = await sql<{ id: string }[]>`
      insert into securities (exchange_id, ticker, name, type, currency)
      select id, ${code}, 'PRICE PAGE LTD', 'stock', 'AUD' from exchanges where code = 'ASX' returning id`;
    id = row!.id;
    // 50 days ago 10.00, 40 days ago 8.00, 20 days ago 12.00, 1 day ago 11.00.
    for (const [days, close] of [
      [50, 10],
      [40, 8],
      [20, 12],
      [1, 11],
    ] as const) {
      await sql`
        insert into prices_daily (security_id, date, close, currency, provider, licence, retrieved_at)
        values (${id}, ${isoDaysAgo(days)}, ${close}, 'AUD', 'test', 'personal', now())`;
    }
  } finally {
    await sql.end();
  }

  await page.goto(`/research/security/${id}?show=research`);
  // Coverage tier (issue #253): not held, watched or researched, so universe until pinned.
  const coverage = page.getByRole("form", { name: "Coverage tier" });
  await expect(coverage).toContainText("Universe (prices only)");
  await coverage.getByLabel("Coverage tier").selectOption("covered");
  await coverage.getByRole("button", { name: "Set" }).click();
  await expect(coverage).toContainText("Covered (full research and valuation) (set by hand)");
  await page.getByRole("navigation", { name: "Parts of this company" }).getByRole("link", { name: "Value" }).click();
  const section = page.getByRole("region", { name: "Price", exact: true });
  await expect(section).toContainText("ASX");
  const chart = section.getByRole("slider", { name: new RegExp(`${code} daily closes`) });
  await expect(chart).toHaveAttribute("aria-valuetext", /: 11\.00 AUD$/);
  await expect(section).toContainText("8.00 to 12.00 AUD");
  // One month before the last close (about 31 days ago) the latest close is 8.00 (40 days ago): 11 / 8 - 1 = +37.5%.
  await expect(chart.locator("..")).toContainText("+37.5%");
  await expect(chart.locator("..")).toContainText("1 month");
  // The history is under three months, so there is no 3-month change.
  await expect(section).not.toContainText("3 months");
  // One step back along the line: the close of 20 days ago. Leaving the chart goes back to the latest.
  await chart.press("ArrowLeft");
  await expect(chart).toHaveAttribute("aria-valuetext", /: 12\.00 AUD$/);
  await chart.blur();
  await expect(chart).toHaveAttribute("aria-valuetext", /: 11\.00 AUD$/);

  // WCAG A/AA (issue #107).
  const results = await (await axeBuilder(page)).withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"]).analyze();
  expect(results.violations.map((v) => v.id)).toEqual([]);
});
