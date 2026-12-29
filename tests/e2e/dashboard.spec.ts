import { expect, test } from "@playwright/test";

// Needs the e2e database (scripts/e2e/setup-database.sh). Made-up data only.
test.skip(!process.env.DATABASE_URL, "No database for end-to-end tests in this environment");

test("Today shows a new holding, and says so where prices are missing", async ({ page }) => {
  const name = `E2E dashboard ${Date.now()}`;
  await page.goto("/portfolio/trades");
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
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Today");
  await expect(page.getByText(/things? to look at\.|Nothing needs you today\./)).toBeVisible();
  await expect(page.getByRole("region", { name: "Your portfolio" })).toContainText(/Waiting for prices|holdings have a price/);
  const todo = page.getByRole("region", { name: "To do" });
  await expect(todo).toContainText(/No price yet for .*DSH/);
  await expect(page.getByRole("region", { name: "What changed this week" })).toBeVisible();
  await expect(page.getByRole("region", { name: "Closest to your buy price" })).toContainText(/No company has a buy price yet|yearly return you want/);
  await expect(page.getByRole("region", { name: "Orion's picks" })).toContainText(/No picks yet|Picks need an opportunity score/);
  await expect(page.getByRole("region", { name: "Coming up" })).toContainText(/Nothing in the next 30 days|RBA cash rate decision|S&P\/ASX|Ex-dividend date/);
});

test("arrange Today: move, hide, show and reset its parts", async ({ page }) => {
  await page.goto("/");
  const regions = () => page.locator("main section[aria-labelledby] h2").allTextContents();
  const usual = ["Your portfolio", "To do", "What changed this week", "Closest to your buy price", "Orion's picks", "Coming up"];
  const moved = ["Your portfolio", "To do", "What changed this week", "Orion's picks", "Closest to your buy price", "Coming up"];
  // The panel may stay open after a change; open it only when closed.
  const openArrange = async () => {
    const panel = page.locator("details", { hasText: "Arrange this screen" });
    if ((await panel.getAttribute("open")) === null) await panel.locator("summary").click();
  };
  // Start from the usual order, whatever an earlier run left.
  await openArrange();
  await page.getByRole("button", { name: "Reset to the usual order" }).click();
  await expect.poll(regions).toEqual(usual);
  await openArrange();
  await page.getByRole("button", { name: "Move Orion's picks up" }).click();
  await expect.poll(regions).toEqual(moved);

  await openArrange();
  await page.getByRole("button", { name: "Hide Coming up" }).click();
  await expect(page.getByRole("region", { name: "Coming up" })).toHaveCount(0);
  await expect(page.getByText("Arrange this screen (1 hidden)")).toBeVisible();

  await openArrange();
  await page.getByRole("button", { name: "Show Coming up" }).click();
  await expect(page.getByRole("region", { name: "Coming up" })).toBeVisible();

  // The layout is kept per user, then put back for other tests.
  await page.reload();
  await expect.poll(regions).toEqual(moved);
  await openArrange();
  await page.getByRole("button", { name: "Reset to the usual order" }).click();
  await expect.poll(regions).toEqual(usual);
});
