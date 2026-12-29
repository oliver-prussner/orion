import { axeBuilder } from "./axe";
import { expect, test } from "@playwright/test";

// Needs the e2e database (scripts/e2e/setup-database.sh). Made-up policy text only.
test.skip(!process.env.DATABASE_URL, "No database for end-to-end tests in this environment");

test("accept Orion's suggested rules with one tap", async ({ page }) => {
  await page.goto("/portfolio/policy");
  await expect(page.getByRole("form", { name: "Your rules" })).toBeVisible();
  const accept = page.getByRole("button", { name: "Use these" });
  // Saved rules are permanent, so on a database that already has some there is nothing to accept.
  test.skip((await accept.count()) === 0, "This database already has saved rules");
  await accept.click();
  await expect(page.getByText("Orion's suggested rules are now yours").last()).toBeVisible();
  await page.reload();
  await expect(page.getByText("Accepted Orion's suggested rules")).toBeVisible();
  await expect(accept).toHaveCount(0);
});

test("write an investment policy, see it checked, keep versions", async ({ page }) => {
  const goals = `Grow long-term wealth ${Date.now()}`;
  await page.goto("/portfolio/policy");
  const form = page.getByRole("form", { name: "Your rules" });
  await form.getByLabel("What the money is for").fill(goals);
  await form.getByLabel("Most in one company").fill("100");
  await form.getByLabel("Most in one sector").fill("");
  await form.getByLabel("Most in speculative ideas").fill("");
  await form.getByLabel("Return a new idea must beat").fill("12");
  await form.getByLabel("What changed and why").fill("First written down");
  await form.getByRole("button", { name: "Save your rules" }).click();
  await expect(form.getByRole("status")).toHaveText(/^Saved as version \d+\.$/);

  // A limit of 100% always holds, whatever the e2e account holds.
  await expect(page.getByText("A new idea must be expected to return at least 12.0% a year.")).toBeVisible();
  await expect(page.getByRole("heading", { name: "History" })).toBeVisible();
  await expect(page.getByText("First written down").first()).toBeVisible();

  // Saving the same policy again is refused.
  await form.getByLabel("What changed and why").fill("No real change");
  await form.getByRole("button", { name: "Save your rules" }).click();
  await expect(form.getByRole("status")).toHaveText("The policy has not changed.");

  // Bad limits get a plain message.
  await form.getByLabel("Most in one company").fill("150");
  await form.getByLabel("What changed and why").fill("Too high");
  await form.getByRole("button", { name: "Save your rules" }).click();
  await expect(form.getByRole("status")).toHaveText(/Most in one company must be a number above 0 and at most 100/);

  const axe = await (await axeBuilder(page)).withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"]).analyze();
  expect(axe.violations).toEqual([]);
});
