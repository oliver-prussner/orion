import { axeBuilder } from "./axe";
import { expect, test } from "@playwright/test";
import postgres from "postgres";
import { securityCode } from "./codes";

// Needs the e2e database (scripts/e2e/setup-database.sh). Made-up company and link only.
test.skip(!process.env.DATABASE_URL, "No database for end-to-end tests in this environment");

test("a link shared from another app is saved as an event for a company", async ({ page }) => {
  const code = securityCode("S");
  const sql = postgres(process.env.DATABASE_URL!, { max: 1 });
  try {
    await sql`
      insert into securities (exchange_id, ticker, name, type, currency)
      select id, ${code}, 'Share Test Ltd', 'stock', 'AUD' from exchanges where code = 'ASX'`;
  } finally {
    await sql.end();
  }

  await page.goto(`/share?text=${encodeURIComponent("Share Test wins contract https://news.example.com/story")}`);
  const form = page.getByRole("form", { name: "Save a shared link" });
  await expect(form.getByLabel("Link")).toHaveValue("https://news.example.com/story");
  await expect(form.getByLabel("Headline")).toHaveValue("Share Test wins contract");
  await form.getByLabel("Code").fill(code);
  await form.getByRole("button", { name: "Save link" }).click();
  await expect(form.getByRole("status")).toContainText("Saved.");

  const axe = await (await axeBuilder(page)).withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"]).analyze();
  expect(axe.violations).toEqual([]);

  await page.goto("/automations?show=news");
  const row = page.getByRole("list", { name: "News", exact: true }).getByRole("listitem").filter({ hasText: code });
  await expect(row).toContainText("Shared link (news.example.com)");
  await row.getByRole("button", { name: `Delete ${code} Share Test wins contract` }).click();
  await row.getByRole("button", { name: `Yes, delete ${code} Share Test wins contract` }).click();
  await expect(row).toHaveCount(0);
});
