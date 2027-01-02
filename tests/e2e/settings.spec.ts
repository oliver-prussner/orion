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

test("the activity log lists changes by day and filters by kind", async ({ page }) => {
  // Make a change so the log has at least one profile entry.
  await page.goto("/settings");
  const prefs = page.getByRole("region", { name: "Preferences" });
  await prefs.getByLabel("Your name (optional)").fill(`Audit ${Date.now()}`);
  await prefs.getByRole("button", { name: "Save preferences" }).click();
  await expect(prefs.getByRole("status")).toHaveText("Saved your name.");

  await page.getByRole("link", { name: "Activity log" }).click();
  await expect(page.getByRole("heading", { level: 1, name: "Activity log" })).toBeVisible();
  await page.getByLabel("Show changes to").selectOption("users");
  await page.getByRole("button", { name: "Show" }).click();
  await expect(page).toHaveURL(/type=users/);
  const latest = page.getByRole("list", { name: /^Changes on/ }).first().getByRole("listitem").first();
  await expect(latest).toContainText("Changed profile");
  await expect(latest).toContainText("settings: preferences");
  await latest.getByText("Changed profile").click();
  await expect(latest.getByText("Display name", { exact: true })).toBeVisible();

  await page.goto("/settings");
  await prefs.getByLabel("Your name (optional)").fill("");
  await prefs.getByRole("button", { name: "Save preferences" }).click();
  await expect(prefs.getByRole("status")).toHaveText("Saved your name.");
});

test("data sources show providers, stores, the AI switch and server settings without values", async ({ page }) => {
  await page.goto("/settings?show=data");
  await expect(page.getByText(/Room in the free database: \d+ of 500 MB used/)).toBeVisible();
  await page.getByRole("heading", { name: "Where the data comes from" }).click();
  const providers = page.getByRole("list", { name: "Data providers" });
  await expect(providers).toContainText("Reserve Bank of Australia");
  await expect(providers).toContainText("SEC EDGAR");
  await expect(providers).toContainText("EODHD (free plan)");
  await expect(providers).toContainText("ASX listed companies");
  await page.getByRole("heading", { name: "AI and spending" }).click();
  await expect(page.getByRole("list", { name: "AI and spending" })).toContainText("Switched off");
  await expect(page.getByRole("heading", { name: "Data quality" })).toBeVisible();
  await page.getByRole("heading", { name: "Server settings" }).click();
  const database = page.getByRole("list", { name: "Server settings" }).getByRole("listitem").filter({ hasText: "Database connection" });
  await expect(database).toContainText(/Set$/);
  // The database URL itself must never appear on the page.
  await expect(page.locator("body")).not.toContainText("postgres://");
});

test("the Claude connector section gives this site's connector address", async ({ page }) => {
  await page.goto("/settings?show=connections");
  const connector = page.getByRole("region", { name: "Claude connector" });
  await connector.getByText("Connect Claude", { exact: true }).click();
  await expect(connector).toContainText(/https?:\/\/[^ ]+\/api\/mcp/);
  await expect(connector).toContainText("cannot accept drafts, change transactions or trade");
});

test("the connector endpoint refuses calls without an Orion token", async ({ request }) => {
  const response = await request.post("/api/mcp", { data: { jsonrpc: "2.0", id: 1, method: "tools/list" }, headers: { accept: "application/json, text/event-stream" } });
  expect(response.status()).toBe(401);
  expect(response.headers()["www-authenticate"]).toContain("/.well-known/oauth-protected-resource/api/mcp");
});

test("links into Settings land on their section", async ({ page }) => {
  // The dashboard's data-quality and job-health items link here.
  for (const [anchor, heading] of [
    ["data-quality", "Data quality"],
    ["job-health", "Scheduled jobs"],
  ] as const) {
    await page.goto(`/settings?show=data#${anchor}`);
    await expect(page.locator(`#${anchor}`)).toBeAttached();
    await expect(page.locator(`#${anchor}`)).toContainText(heading);
  }
});
