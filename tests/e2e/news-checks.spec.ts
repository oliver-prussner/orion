import { expect, test } from "@playwright/test";
import postgres from "postgres";
import { exampleValuationInputs } from "@/core/valuation/example-inputs";
import { runValuation } from "@/core/valuation/inputs";
import { axeBuilder } from "./axe";
import { securityCode } from "./codes";

// Needs the e2e database (scripts/e2e/setup-database.sh). Made-up company and news only.
test.skip(!process.env.DATABASE_URL, "No database for end-to-end tests in this environment");

test("agreeing that small news changes nothing takes the company off the re-research list", async ({ page }) => {
  const code = securityCode("NC");
  const user = process.env.ORION_E2E_USER_ID!;
  const day = (daysAgo: number) => new Date(Date.now() - daysAgo * 86_400_000).toISOString().slice(0, 10);
  const sql = postgres(process.env.DATABASE_URL!, { max: 1 });
  try {
    const [security] = await sql<{ id: string }[]>`
      insert into securities (exchange_id, ticker, name, type, currency)
      select id, ${code}, 'News Test Ltd', 'stock', 'AUD' from exchanges where code = 'ASX' returning id`;
    const [list] = await sql<{ id: string }[]>`insert into watchlists (user_id, name) values (${user}, ${`News ${code}`}) returning id`;
    await sql`insert into watchlist_items (user_id, watchlist_id, security_id) values (${user}, ${list!.id}, ${security!.id})`;
    await sql`
      insert into valuation_versions (user_id, security_id, version_number, method, as_of, currency, base_value_per_share, low_value_per_share, high_value_per_share, inputs, outputs, data_snapshot)
      values (${user}, ${security!.id}, 1, 'dcf', ${day(30)}, 'AUD', 10, 6, 16,
        ${sql.json(JSON.parse(JSON.stringify(exampleValuationInputs)))}, ${sql.json(JSON.parse(JSON.stringify(runValuation(exampleValuationInputs))))}, ${sql.json({ source: "e2e" })})`;
    const [event] = await sql<{ id: string }[]>`
      insert into events (user_id, kind, category, occurred_on, title, materiality, source, source_description)
      values (${user}, 'announcement', 'takeover', ${day(5)}, 'Buys a small made-up mine', 'material', 'manual', 'Made-up') returning id`;
    await sql`insert into event_links (event_id, user_id, security_id) values (${event!.id}, ${user}, ${security!.id})`;
    await sql`
      insert into news_checks (user_id, security_id, note, source_url, covers_through, proposer)
      values (${user}, ${security!.id}, 'The mine costs about 0.2% of the company.', 'https://example.com/news', ${day(5)}, 'Claude via the Orion connector')`;
  } finally {
    await sql.end();
  }

  await page.setViewportSize({ width: 390, height: 664 });
  await page.goto("/");
  await expect(page.getByRole("list", { name: "To do" }).getByRole("link", { name: /Approve what Claude prepared/ })).toHaveAttribute("href", "/research/waiting");
  await page.goto("/research/waiting");
  await expect(page.getByRole("list", { name: "News that may change nothing" }).getByRole("listitem").filter({ hasText: "News Test Ltd" }).last()).toContainText("The mine costs about 0.2% of the company.");
  await page.goto("/research");
  const item = page.getByRole("list", { name: "Changed since the research" }).getByRole("listitem").filter({ hasText: "News Test Ltd" }).filter({ hasText: code });
  await expect(item).toContainText("Buys a small made-up mine");
  const form = page.getByRole("form", { name: new RegExp(`Decide on the news check for .*${code}`) });
  await expect(item).toContainText("thinks nothing changes. The mine costs about 0.2% of the company.");
  const axe = await (await axeBuilder(page)).include('ul[aria-label="Changed since the research"]').analyze();
  expect(axe.violations).toEqual([]);
  await form.getByRole("button", { name: "Agree, nothing changes" }).click();
  await expect(item).toHaveCount(0);
  await page.reload();
  await expect(page.getByRole("heading", { name: "Your companies" })).toBeVisible();
  await expect(item).toHaveCount(0);
});
