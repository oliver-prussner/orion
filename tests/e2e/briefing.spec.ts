import { axeBuilder } from "./axe";
import { expect, test } from "@playwright/test";

// Needs the e2e database (scripts/e2e/setup-database.sh). Reads whatever the other tests stored.
test.skip(!process.env.DATABASE_URL, "No database for end-to-end tests in this environment");

test("open the weekly briefing from the dashboard", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("main").getByRole("link", { name: "Weekly briefing" }).click();
  await expect(page.getByRole("heading", { level: 1, name: "Weekly briefing" })).toBeVisible();
  await expect(page.getByRole("list", { name: "Headlines" }).getByRole("listitem").first()).toBeVisible();
  for (const section of ["Orion's picks", "Picks track record", "Price moves", "If things go wrong"]) {
    await expect(page.getByRole("heading", { level: 2, name: section })).toBeVisible();
  }
  // A part with nothing in it is one line in one list, not an empty card.
  const parts = { "Your reasons for owning": "None of the reasons", "News and filings": "No news", "Coming up next week": "No dates", "New since you last looked": "Nothing new", "Research to look at again": "No research due", "Ideas in progress": "No ideas" };
  for (const [section, quiet] of Object.entries(parts)) {
    const heading = page.getByRole("heading", { level: 2, name: section });
    const line = page.getByRole("list", { name: "Nothing to do here" }).getByText(quiet);
    await expect(heading.or(line)).toHaveCount(1);
  }
  const axe = await (await axeBuilder(page)).withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"]).analyze();
  expect(axe.violations).toEqual([]);
});
