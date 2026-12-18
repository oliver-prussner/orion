import { expect, test } from "@playwright/test";

// Needs the e2e database (scripts/e2e/setup-database.sh), which seeds the made-up ASX codes ZZA and ZZB.
test.skip(!process.env.DATABASE_URL, "No database for end-to-end tests in this environment");

test("create a comparison, see why it cannot conclude yet, delete it", async ({ page }) => {
  const name = `E2E comparison ${Date.now()}`;
  await page.goto("/comparisons");

  await page.getByLabel("Comparison name").fill(name);
  await page.getByLabel("Companies").fill("ZZA, NOPE");
  await page.getByRole("button", { name: "Create comparison" }).click();
  await expect(page.getByRole("status").filter({ hasText: "Orion does not know" })).toContainText("ASX:NOPE");

  await page.getByLabel("Companies").fill("ZZA, ZZB");
  await page.getByRole("button", { name: "Create comparison" }).click();
  await expect(page.getByRole("heading", { level: 1, name })).toBeVisible();
  await expect(page.getByRole("list", { name: "Companies" })).toContainText("ASX:ZZA");
  const conclusion = page.getByRole("region", { name: /Conclusion/ });
  await expect(conclusion).toContainText("Not enough evidence");
  await expect(conclusion).toContainText("No financial statements are stored yet for ASX:ZZA, ASX:ZZB.");

  await page.getByRole("button", { name: "Delete comparison" }).click();
  await expect(page).toHaveURL(/\/comparisons$/);
  await expect(page.getByRole("link", { name })).toHaveCount(0);
});
