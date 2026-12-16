import { expect, test } from "@playwright/test";

// Needs the e2e database (scripts/e2e/setup-database.sh). Acts as the made-up e2e user.
test.skip(!process.env.DATABASE_URL, "No database for end-to-end tests in this environment");

test("profile shows the sign-in email and preferences save", async ({ page }) => {
  await page.goto("/settings");
  const profile = page.getByRole("region", { name: "Profile" });
  await expect(profile).toContainText("e2e@example.com");

  const prefs = page.getByRole("region", { name: "Preferences" });
  await expect(prefs.getByLabel("Reporting currency")).toHaveValue("AUD");
  await prefs.getByLabel("Your name (optional)").fill("E2E Tester");
  await prefs.getByLabel("Time zone").selectOption("Australia/Perth");
  await prefs.getByRole("button", { name: "Save preferences" }).click();
  await expect(prefs.getByRole("status")).toHaveText("Saved your name and time zone.");

  await page.reload();
  await expect(prefs.getByLabel("Your name (optional)")).toHaveValue("E2E Tester");
  await expect(prefs.getByLabel("Time zone")).toHaveValue("Australia/Perth");

  // Put it back so the test can run again on the same database.
  await prefs.getByLabel("Your name (optional)").fill("");
  await prefs.getByLabel("Time zone").selectOption("Australia/Sydney");
  await prefs.getByRole("button", { name: "Save preferences" }).click();
  await expect(prefs.getByRole("status")).toHaveText("Saved your name and time zone.");
});
