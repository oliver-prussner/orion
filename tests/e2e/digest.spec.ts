import { expect, test } from "@playwright/test";
import postgres from "postgres";

// Needs the e2e database (scripts/e2e/setup-database.sh). Made-up alerts only.
test.skip(!process.env.DATABASE_URL, "No database for end-to-end tests in this environment");

test("the daily digest lists act-now and review-today alerts and clears them when read (D-041)", async ({ page }) => {
  const tag = String(Date.now()).slice(-6);
  const user = process.env.ORION_E2E_USER_ID ?? "00000000-0000-4000-8000-0000000000e2";
  const sql = postgres(process.env.DATABASE_URL!, { max: 1 });
  try {
    await sql`
      insert into alerts (user_id, materiality, level, title, reason, dedupe_key)
      values (${user}, 'material', 'act_now', ${`DG${tag}: one of your reasons no longer holds`}, 'Margins expand failed.', ${`e2e:digest:${tag}:1`}),
             (${user}, 'notable', 'review_today', ${`DG${tag}: closed above $10.00`}, 'Closed at $10.50.', ${`e2e:digest:${tag}:2`}),
             (${user}, 'info', 'for_record', ${`DG${tag}: portfolio summary`}, 'Value unchanged.', ${`e2e:digest:${tag}:3`})`;
  } finally {
    await sql.end();
  }

  await page.goto("/");
  await expect(page.getByRole("region", { name: "To do" })).toContainText(`DG${tag}: one of your reasons no longer holds`);
  await page.goto("/digest");
  const actNow = page.getByRole("list", { name: "Act now" });
  const review = page.getByRole("list", { name: "Review today" });
  await expect(actNow.getByRole("listitem").filter({ hasText: `DG${tag}: one of your reasons no longer holds` })).toBeVisible();
  await expect(review.getByRole("listitem").filter({ hasText: `DG${tag}: closed above $10.00` })).toBeVisible();
  await expect(page.getByText(`DG${tag}: portfolio summary`)).toHaveCount(0);

  const item = actNow.getByRole("listitem").filter({ hasText: `DG${tag}` });
  await item.getByRole("button", { name: "Useful", exact: true }).click();
  // The card closes to one line and can be taken back.
  await item.getByRole("button", { name: "Undo" }).click();
  await expect(item.getByRole("button", { name: "Undo" })).toBeHidden();
  await item.getByRole("button", { name: "Not useful" }).click();
  await expect(item.getByRole("button", { name: "Undo" })).toBeVisible();
  await page.reload();
  await expect(item).toHaveCount(0);
  // The answer that stands is the last one (D-205).
  const check = postgres(process.env.DATABASE_URL!, { max: 1 });
  const rated = await check`select rating from alerts where dedupe_key = ${`e2e:digest:${tag}:1`}`;
  await check.end();
  expect(rated[0]?.rating).toBe("not_useful");
});
