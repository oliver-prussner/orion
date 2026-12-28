import { axeBuilder } from "./axe";
import { expect, test } from "@playwright/test";
import { securityCode } from "./codes";

// Needs the e2e database (scripts/e2e/setup-database.sh). Made-up security only.
test.skip(!process.env.DATABASE_URL, "No database for end-to-end tests in this environment");

test("find a security, add one Orion has not seen, then find it", async ({ page }) => {
  const code = securityCode("K");

  await page.goto("/research");
  await page.getByRole("search", { name: "Find a security" }).getByLabel("Find a company by code or name").fill(code);
  await page.getByRole("search", { name: "Find a security" }).getByRole("button", { name: "Search" }).click();
  await expect(page.getByRole("heading", { level: 1, name: "Find a security" })).toBeVisible();
  await expect(page.getByText(`Nothing in Orion matches “${code}”.`)).toBeVisible();

  // A missing name is refused with a message.
  const add = page.getByRole("form", { name: "Add a listing Orion has not seen" });
  await expect(add.getByLabel("Code")).toHaveValue(code);
  await add.getByLabel("Company name").fill(" ");
  await add.getByRole("button", { name: "Add and open" }).click();
  await expect(page.getByRole("form", { name: "Add a listing Orion has not seen" }).getByRole("alert")).toContainText("Enter the company name.");

  const again = page.getByRole("form", { name: "Add a listing Orion has not seen" });
  await again.getByLabel("Code").fill(code);
  await again.getByLabel("Company name").fill("SEARCH TEST LTD");
  await again.getByRole("button", { name: "Add and open" }).click();
  await expect(page.getByRole("heading", { level: 1 })).toContainText("SEARCH TEST LTD");
  await page.getByRole("navigation", { name: "Parts of this company" }).getByRole("link", { name: "Value" }).click();
  await expect(page.getByRole("region", { name: "Price", exact: true })).toContainText("No closing prices stored yet");

  // Now found by name, linking to its page; no add form for an exact code match.
  await page.goto(`/research/search?q=${encodeURIComponent("search test")}`);
  const results = page.getByRole("table", { name: "Securities matching search test" });
  await expect(results.getByRole("link", { name: code })).toBeVisible();
  await page.goto(`/research/search?q=${code}`);
  await expect(page.getByRole("form", { name: "Add a listing Orion has not seen" })).toHaveCount(0);

  // WCAG A/AA (issue #107).
  const results2 = await (await axeBuilder(page)).withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"]).analyze();
  expect(results2.violations.map((v) => v.id)).toEqual([]);
});
