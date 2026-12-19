import AxeBuilder from "@axe-core/playwright";
import { expect, test } from "@playwright/test";

// Needs the e2e database (scripts/e2e/setup-database.sh). Made-up policy text only.
test.skip(!process.env.DATABASE_URL, "No database for end-to-end tests in this environment");

test("write an investment policy, see it checked, keep versions", async ({ page }) => {
  const goals = `Grow long-term wealth ${Date.now()}`;
  await page.goto("/portfolio/policy");
  const form = page.getByRole("form", { name: "Change the investment policy" });
  await form.getByLabel("Goals").fill(goals);
  await form.getByLabel("Largest position %").fill("100");
  await form.getByLabel("Largest sector %").fill("");
  await form.getByLabel("Speculative ideas %").fill("");
  await form.getByLabel("Required return % a year").fill("12");
  await form.getByLabel("What changed and why").fill("First written down");
  await form.getByRole("button", { name: "Save as new policy version" }).click();
  await expect(form.getByRole("status")).toHaveText(/^Saved as policy version \d+\.$/);

  // A limit of 100% always holds, whatever the e2e account holds.
  await expect(page.getByText("Required return: 12.0% a year")).toBeVisible();
  await expect(page.getByRole("heading", { name: "History" })).toBeVisible();
  await expect(page.getByText("First written down").first()).toBeVisible();

  // Saving the same policy again is refused.
  await form.getByLabel("What changed and why").fill("No real change");
  await form.getByRole("button", { name: "Save as new policy version" }).click();
  await expect(form.getByRole("status")).toHaveText("The policy has not changed.");

  // Bad limits get a plain message.
  await form.getByLabel("Largest position %").fill("150");
  await form.getByLabel("What changed and why").fill("Too high");
  await form.getByRole("button", { name: "Save as new policy version" }).click();
  await expect(form.getByRole("status")).toHaveText(/Largest position % must be a number above 0 and at most 100/);

  const axe = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"]).analyze();
  expect(axe.violations).toEqual([]);
});
