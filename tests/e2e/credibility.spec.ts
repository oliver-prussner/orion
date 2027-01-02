import { expect, test } from "@playwright/test";
import postgres from "postgres";
import { fullDate } from "../../src/lib/ui/dates";
import { securityCode } from "./codes";

/** A date this many days ago, as a form takes it and as the page writes it. */
const daysAgo = (days: number) => {
  const iso = new Date(Date.now() - days * 86_400_000).toISOString().slice(0, 10);
  return { iso, words: fullDate(iso) };
};

// Needs the e2e database (scripts/e2e/setup-database.sh). Made-up company and promises only.
test.skip(!process.env.DATABASE_URL, "No database for end-to-end tests in this environment");

test("record a management promise and its outcome, and see the share kept (#254)", async ({ page }) => {
  const code = securityCode("L");
  const [said, due, resolvedOn] = [daysAgo(300), daysAgo(100), daysAgo(2)];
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
  await add.getByLabel("What was promised").fill("First production by mid-year");
  await add.getByLabel("Said on").fill(said.iso);
  await add.getByLabel("Due by").fill(due.iso);
  await add.getByLabel("Where it was said").fill("Investor presentation, slide 7");
  await add.getByRole("button", { name: "Record promise" }).click();
  await expect(add.getByRole("status")).toContainText("Promise recorded.");

  const open = page.getByRole("list", { name: "Open promises" }).getByRole("listitem").filter({ hasText: "First production by mid-year" });
  await expect(open).toContainText(`due ${due.words}`);
  const resolve = open.getByRole("form", { name: "Record the outcome of First production by mid-year" });
  await resolve.getByLabel("Outcome").selectOption("partly");
  await resolve.getByLabel("On", { exact: true }).fill(resolvedOn.iso);
  await resolve.getByLabel("Shown in").fill("June quarterly report");
  await resolve.getByRole("button", { name: "Record outcome" }).click();

  const resolved = page.getByRole("table", { name: "Resolved promises" });
  await expect(resolved).toContainText(`Partly delivered on ${resolvedOn.words}`);
  await expect(page.getByRole("region", { name: "Does management keep its word?" })).toContainText("Promises kept: 50% of 1 resolved");

  // The promise and its outcome appear on the company's "What changed" timeline, labelled. The outcome is news until marked as read; what was said months ago is not.
  await page.reload();
  const timeline = page.getByRole("list", { name: "Timeline" });
  await expect(timeline).toContainText("Promise partly delivered: First production by mid-year");
  await expect(timeline).toContainText("Management guided: First production by mid-year (by ");
  await expect(timeline).toContainText("Guidance");
  const since = page.getByLabel("Since you last looked");
  await expect(since).toContainText("1 new: 1 fact.");
  await since.getByRole("button", { name: "Mark as read" }).click();
  await expect(page.getByLabel("Since you last looked")).toContainText("Nothing new");

  // The company's first tab says how the record stands, and leads to it.
  await page.goto(`/research/security/${id}`);
  await page.getByRole("link", { name: /Nearly kept the one forecast or promise checked/ }).click();
  await expect(page.getByRole("heading", { name: "Does management keep its word?" })).toBeInViewport();
});
