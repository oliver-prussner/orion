import { expect, test } from "@playwright/test";
import postgres from "postgres";
import { securityCode } from "./codes";

// Needs the e2e database (scripts/e2e/setup-database.sh). Made-up company and promises only.
test.skip(!process.env.DATABASE_URL, "No database for end-to-end tests in this environment");

test("record a management promise and its outcome, and see the share kept (#254)", async ({ page }) => {
  const code = securityCode("L");
  const sql = postgres(process.env.DATABASE_URL!, { max: 1 });
  let id: string;
  try {
    const [row] = await sql<{ id: string }[]>`
      insert into securities (exchange_id, ticker, name, type, currency)
      select id, ${code}, 'PROMISE TEST LTD', 'stock', 'AUD' from exchanges where code = 'ASX' returning id`;
    id = row!.id;
  } finally {
    await sql.end();
  }

  await page.goto(`/research/security/${id}?show=research#credibility`);
  const add = page.getByRole("form", { name: "Record a management promise" });
  await page.getByText("Record a promise").click();
  await add.getByLabel("What was promised").fill("First production by June 2026");
  await add.getByLabel("Said on").fill("2025-09-01");
  await add.getByLabel("Due by").fill("2026-06-30");
  await add.getByLabel("Where it was said").fill("Investor presentation, slide 7");
  await add.getByRole("button", { name: "Record promise" }).click();
  await expect(add.getByRole("status")).toContainText("Promise recorded.");

  const open = page.getByRole("list", { name: "Open promises" }).getByRole("listitem").filter({ hasText: "First production by June 2026" });
  await expect(open).toContainText("due 30 June 2026");
  const resolve = open.getByRole("form", { name: "Record the outcome of First production by June 2026" });
  await resolve.getByLabel("Outcome").selectOption("partly");
  await resolve.getByLabel("On", { exact: true }).fill("2026-07-15");
  await resolve.getByLabel("Shown in").fill("June quarterly report");
  await resolve.getByRole("button", { name: "Record outcome" }).click();

  const resolved = page.getByRole("table", { name: "Resolved promises" });
  await expect(resolved).toContainText("Partly delivered on 15 July 2026");
  await expect(page.getByRole("region", { name: "Does management keep its word?" })).toContainText("Promises kept: 50% of 1 resolved");

  // The promise and its outcome appear on the company's "What changed" timeline, labelled, and count as new until marked as read.
  await page.reload();
  const timeline = page.getByRole("list", { name: "Timeline" });
  await expect(timeline).toContainText("Promise partly delivered: First production by June 2026");
  await expect(timeline).toContainText("Management guided: First production by June 2026 (by 30 June");
  await expect(timeline).toContainText("Guidance");
  const since = page.getByLabel("Since you last looked");
  await expect(since).toContainText("2 new: 1 fact, 1 guidance item.");
  await since.getByRole("button", { name: "Mark as read" }).click();
  await expect(page.getByLabel("Since you last looked")).toContainText("Nothing new");

  // The company's first tab says how the record stands, and leads to it.
  await page.goto(`/research/security/${id}`);
  await page.getByRole("link", { name: /Nearly kept the one forecast or promise checked/ }).click();
  await expect(page.getByRole("heading", { name: "Does management keep its word?" })).toBeInViewport();
});
