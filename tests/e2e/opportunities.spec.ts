import { axeBuilder } from "./axe";
import { expect, test } from "@playwright/test";
import postgres from "postgres";
import { securityCode } from "./codes";

// Needs the e2e database (scripts/e2e/setup-database.sh). Made-up company only.
test.skip(!process.env.DATABASE_URL, "No database for end-to-end tests in this environment");

test("opportunity cost lists a watched security without a valuation as not ranked", async ({ page }) => {
  const code = securityCode("O");
  const user = process.env.ORION_E2E_USER_ID ?? "00000000-0000-4000-8000-0000000000e2";
  const sql = postgres(process.env.DATABASE_URL!, { max: 1 });
  try {
    const [security] = await sql<{ id: string }[]>`
      insert into securities (exchange_id, ticker, name, type, currency)
      select id, ${code}, 'Opportunity Test Ltd', 'stock', 'AUD' from exchanges where code = 'ASX' returning id`;
    const [list] = await sql<{ id: string }[]>`insert into watchlists (user_id, name) values (${user}, ${`Ideas ${code}`}) returning id`;
    await sql`insert into watchlist_items (user_id, watchlist_id, security_id) values (${user}, ${list!.id}, ${security!.id})`;
  } finally {
    await sql.end();
  }

  await page.goto("/portfolio/trades");
  await page.goto("/portfolio");
  await page.getByRole("main").getByRole("link", { name: "Best use of new money" }).click();
  await expect(page.getByRole("heading", { name: "Best use of new money", level: 1 })).toBeVisible();
  // The first few show; the rest unfold.
  const unranked = page.getByRole("region", { name: "Can't be ranked yet" });
  await expect(unranked).toBeVisible();
  const more = unranked.getByText(/^Show \d+ more$/);
  if (await more.isVisible()) await more.click();
  await expect(page.getByRole("list", { name: "Can't be ranked yet" }).getByRole("listitem").filter({ hasText: code })).toContainText("You watch it. No valuation saved yet.");

  const axe = await (await axeBuilder(page)).withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"]).analyze();
  expect(axe.violations).toEqual([]);
});
