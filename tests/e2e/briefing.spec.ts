import { axeBuilder } from "./axe";
import { expect, test } from "@playwright/test";

// Needs the e2e database (scripts/e2e/setup-database.sh). Reads whatever the other tests stored.
test.skip(!process.env.DATABASE_URL, "No database for end-to-end tests in this environment");

test("open the weekly briefing from the dashboard", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("main").getByRole("link", { name: "Weekly briefing" }).click();
  await expect(page.getByRole("heading", { level: 1, name: "Weekly briefing" })).toBeVisible();
  await expect(page.getByRole("list", { name: "Headlines" }).getByRole("listitem").first()).toBeVisible();
  for (const section of ["Orion's picks", "Picks track record", "Your reasons for owning", "News and filings", "Price moves", "Coming up next week", "New since you last looked", "If things go wrong", "Research to look at again", "Ideas in progress"]) {
    await expect(page.getByRole("heading", { level: 2, name: section })).toBeVisible();
  }
  const axe = await (await axeBuilder(page)).withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"]).analyze();
  expect(axe.violations).toEqual([]);
});
