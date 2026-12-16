import { expect, test } from "@playwright/test";

// Needs the e2e database (scripts/e2e/setup-database.sh). Made-up codes only.
test.skip(!process.env.DATABASE_URL, "No database for end-to-end tests in this environment");

test("create a watchlist, add securities, edit a note, remove one, delete the list", async ({ page }) => {
  const name = `E2E list ${Date.now()}`;
  const code = `Q${String(Date.now()).slice(-4)}`;
  await page.goto("/watchlists");
  await page.getByLabel("Watchlist name").fill(name);
  await page.getByRole("button", { name: "Create watchlist" }).click();
  const list = page.getByRole("article", { name });
  await expect(list).toBeVisible();
  await expect(list).toContainText("Nothing on this watchlist yet.");

  // A code Orion has not seen needs the company name.
  await list.getByLabel("ASX code").fill(code);
  await list.getByRole("button", { name: "Add to watchlist" }).click();
  await expect(list.getByRole("status")).toContainText("is not in Orion yet");
  await list.getByLabel("Company name").fill("Example Watch Holdings");
  await list.getByLabel("Why you are watching it (optional)").fill("Cheap on reserves");
  await list.getByRole("button", { name: "Add to watchlist" }).click();
  await expect(list.getByRole("status")).toHaveText(`Added ${code}.`);

  const table = list.getByRole("table", { name: "Watchlist securities" });
  const row = table.getByRole("row", { name: new RegExp(code) });
  await expect(row).toContainText("Example Watch Holdings");
  await expect(row).toContainText("Pending");
  await expect(row.getByRole("textbox", { name: `Note for ${code}` })).toHaveValue("Cheap on reserves");
  await expect(list).toContainText("Prices show as pending");

  // Adding it again is refused.
  await list.getByLabel("ASX code").fill(code.toLowerCase());
  await list.getByRole("button", { name: "Add to watchlist" }).click();
  await expect(list.getByRole("status")).toHaveText(`${code} is already on this watchlist.`);

  // Edit the note.
  await row.getByRole("textbox", { name: `Note for ${code}` }).fill("Waiting for the feasibility study");
  await row.getByRole("button", { name: `Save note for ${code}` }).click();
  await page.reload();
  await expect(page.getByRole("article", { name }).getByRole("textbox", { name: `Note for ${code}` })).toHaveValue("Waiting for the feasibility study");

  // Search finds securities already in Orion; a second list can add it from the results.
  const second = `${name} B`;
  await page.getByLabel("Watchlist name").fill(second);
  await page.getByRole("button", { name: "Create watchlist" }).click();
  const other = page.getByRole("article", { name: second });
  await other.getByLabel("Code or name").fill("example watch");
  await other.getByRole("button", { name: "Search" }).click();
  await page.getByRole("list", { name: "Search results" }).getByRole("button", { name: `Add ${code}` }).click();
  await expect(page.getByRole("article", { name: second }).getByRole("table", { name: "Watchlist securities" })).toContainText(code);

  // Remove the item, then delete the list.
  const secondList = page.getByRole("article", { name: second });
  await secondList.getByRole("button", { name: `Remove ${code}` }).click();
  await expect(secondList).toContainText("Nothing on this watchlist yet.");
  await secondList.getByText("Delete this watchlist").click();
  await secondList.getByRole("checkbox").check();
  await secondList.getByRole("button", { name: "Delete watchlist" }).click();
  await expect(page.getByRole("navigation", { name: "Your watchlists" })).not.toContainText(second);
});
