import { expect, test } from "@playwright/test";

// Needs the e2e database (scripts/e2e/setup-database.sh). Made-up data only.
test.skip(!process.env.DATABASE_URL, "No database for end-to-end tests in this environment");

test("dashboard summarises a new holding and shows pending states where prices are missing", async ({ page }) => {
  const name = `E2E dashboard ${Date.now()}`;
  await page.goto("/portfolio");
  await page.getByLabel("Account name").fill(name);
  await page.getByRole("button", { name: "Add account" }).click();
  const account = page.getByRole("article", { name: new RegExp(name) });
  await account.getByLabel("Type").selectOption("buy");
  await account.getByLabel("Date", { exact: true }).fill("2026-07-01");
  await account.getByLabel("ASX code").fill("DSH");
  await account.getByLabel("Company name").first().fill("Dashboard Test Holdings");
  await account.getByLabel("Units").fill("1000000");
  await account.getByLabel("Price per unit").fill("100");
  await account.getByRole("button", { name: "Add transaction" }).click();
  await expect(account.getByRole("table", { name: "Holdings" })).toContainText("DSH");

  await page.goto("/");
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Dashboard");
  const portfolio = page.getByRole("region", { name: "Portfolio" });
  const largest = portfolio.getByRole("table", { name: "Largest holdings" });
  await expect(largest.getByRole("row", { name: /DSH/ })).toContainText("Pending");
  await expect(page.getByRole("region", { name: "Needs attention" })).toContainText(/No price yet for .*DSH/);
  await expect(page.getByRole("region", { name: "Research" })).toContainText(/holdings? (has|have) no published research|No research yet/);
  await expect(page.getByRole("region", { name: "Valuation gaps" })).toContainText(/No valuations saved yet|Margin of safety/);
  await expect(page.getByRole("region", { name: "Portfolio rules" })).toContainText(/No accounts with working holdings yet|investment policy/);
  await expect(page.getByRole("region", { name: "Watchlist moves" })).toBeVisible();
  await expect(page.getByRole("region", { name: "Top opportunities" })).toContainText(/No company has an opportunity score yet|Ranked by opportunity score/);
  await expect(page.getByRole("region", { name: "Coming up" })).toContainText(/Nothing in the next 30 days|RBA cash rate decision|S&P\/ASX/);
});

test("arrange the dashboard: move, hide, show and reset widgets", async ({ page }) => {
  await page.goto("/");
  const regions = () => page.locator("main section[aria-labelledby] h2").allTextContents();
  // The panel may stay open after a change; open it only when closed.
  const openArrange = async () => {
    const panel = page.locator("details", { hasText: "Arrange dashboard" });
    if ((await panel.getAttribute("open")) === null) await panel.locator("summary").click();
  };
  // Start from the default layout, whatever an earlier run left.
  await openArrange();
  await page.getByRole("button", { name: "Reset to the default layout" }).click();
  await expect.poll(regions).toEqual(["Needs attention", "Portfolio", "Top opportunities", "Watchlist moves", "Research", "Valuation gaps", "Portfolio rules", "Coming up"]);
  await openArrange();
  await page.getByRole("button", { name: "Move Research up" }).click();
  await expect.poll(regions).toEqual(["Needs attention", "Portfolio", "Top opportunities", "Research", "Watchlist moves", "Valuation gaps", "Portfolio rules", "Coming up"]);

  await openArrange();
  await page.getByRole("button", { name: "Hide Valuation gaps" }).click();
  await expect(page.getByRole("region", { name: "Valuation gaps" })).toHaveCount(0);
  await expect(page.getByText("Arrange dashboard (1 hidden)")).toBeVisible();

  await openArrange();
  await page.getByRole("button", { name: "Show Valuation gaps" }).click();
  await expect(page.getByRole("region", { name: "Valuation gaps" })).toBeVisible();

  // The layout is kept per user, then put back for other tests.
  await page.reload();
  await expect.poll(regions).toEqual(["Needs attention", "Portfolio", "Top opportunities", "Research", "Watchlist moves", "Valuation gaps", "Portfolio rules", "Coming up"]);
  await openArrange();
  await page.getByRole("button", { name: "Reset to the default layout" }).click();
  await expect.poll(regions).toEqual(["Needs attention", "Portfolio", "Top opportunities", "Watchlist moves", "Research", "Valuation gaps", "Portfolio rules", "Coming up"]);
});
