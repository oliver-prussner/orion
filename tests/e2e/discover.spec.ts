import AxeBuilder from "@axe-core/playwright";
import { expect, test } from "@playwright/test";

// Needs the e2e database (scripts/e2e/setup-database.sh). Reads whatever made-up securities other specs created.
test.skip(!process.env.DATABASE_URL, "No database for end-to-end tests in this environment");

test("coverage tiers and a transparent screen", async ({ page }) => {
  await page.goto("/research");
  await page.getByRole("link", { name: "Discover" }).click();
  await expect(page.getByRole("heading", { level: 1, name: "Discover" })).toBeVisible();
  await expect(page.getByRole("region", { name: "Coverage" })).toContainText("Universe");

  await page.getByLabel("Field 1").selectOption({ label: "Gross margin (latest year)" });
  await page.getByLabel("Threshold 1").fill("0.5");
  await page.getByRole("button", { name: "Run screen" }).click();
  await expect(page.getByRole("heading", { name: /^Results: \d+ of \d+ pass every criterion$/ })).toBeVisible();
  await expect(page.getByRole("columnheader", { name: "Gross margin (latest year) ≥ 50.0%" })).toBeVisible();
  await expect(page.getByText("Gross margin (latest year):", { exact: false }).first()).toBeVisible();

  // A threshold that is not a number is refused with the reason.
  await page.goto("/research/discover?field=roic&op=at_least&min=lots");
  await expect(page.getByRole("region", { name: "Screen" }).getByRole("alert")).toContainText('"lots" is not a number.');

  const results = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"]).analyze();
  expect(results.violations.map((v) => v.id)).toEqual([]);
});
