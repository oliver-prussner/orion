import AxeBuilder from "@axe-core/playwright";
import { expect, test } from "@playwright/test";

// Needs the e2e database (scripts/e2e/setup-database.sh).
test.skip(!process.env.DATABASE_URL, "No database for end-to-end tests in this environment");

test("the proof-of-value page lists the four counted measures and the judgement measure", async ({ page }) => {
  await page.goto("/research");
  await expect(page.getByRole("link", { name: "Proof of value" })).toHaveAttribute("href", "/research/proof-gate");
  await page.goto("/research/proof-gate");
  await expect(page.getByRole("heading", { name: "Is Orion worth paying for?" })).toBeVisible();
  await expect(page.getByText(/Proof period 2026-12-19 to 2027-03-19/)).toBeVisible();
  const measures = page.getByRole("list", { name: "Proof measures" }).getByRole("listitem");
  await expect(measures).toHaveCount(5);
  await expect(measures.nth(0)).toContainText("Buys and sells with a written thesis");
  await expect(measures.nth(1)).toContainText("Target: At least 5");
  await expect(measures.nth(2)).toContainText("Event alerts worth reading");
  await expect(measures.nth(2)).toContainText("Not measured yet");
  await expect(measures.nth(4)).toContainText("Time spent reviewing");
  const results = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"]).analyze();
  expect(results.violations).toEqual([]);
});
