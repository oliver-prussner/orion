import { expect, test } from "@playwright/test";
import { openNewList } from "./watchlist-form";

// Needs the e2e database (scripts/e2e/setup-database.sh). Made-up codes and prices only.
test.skip(!process.env.DATABASE_URL, "No database for end-to-end tests in this environment");

const stamp = () => String(Date.now()).slice(-4);

test("create a watchlist, add securities, edit an item, remove one, delete the list", async ({ page }) => {
  const name = `E2E list ${Date.now()}`;
  const code = `Q${stamp()}`;
  await page.goto("/watchlists");
  await openNewList(page);
  await page.getByLabel("Watchlist name").fill(name);
  await page.getByRole("button", { name: "Create watchlist" }).click();
  const list = page.getByRole("article", { name });
  await expect(list).toBeVisible();
  await expect(list).toContainText("Nothing on this watchlist yet.");

  await list.getByText("Add one Orion doesn't know").click();

  // A code Orion has not seen needs the company name; the typed values survive the refusal.
  await list.getByLabel("Code", { exact: true }).fill(code);
  await list.getByRole("button", { name: "Add to watchlist" }).click();
  await expect(list.getByRole("status")).toContainText("is not in Orion yet");
  await list.getByLabel("Company name").fill("Example Watch Holdings");
  await list.getByLabel("Why you are watching it (optional)").fill("Cheap on reserves");
  await list.getByLabel("Entry price (optional)").fill("1.25");
  await list.getByRole("button", { name: "Add to watchlist" }).click();
  await expect(list.getByRole("status")).toHaveText(`Added ${code}.`);

  const row = list.getByRole("list", { name: "No buy price yet" }).getByRole("listitem").filter({ hasText: code });
  await expect(row).toContainText("Example Watch Holdings");
  await expect(row).toContainText("No price yet");
  await expect(row).toContainText("Cheap on reserves");
  await expect(row).toContainText("Your entry $1.25");
  await expect(row).toContainText("Not valued yet");
  await expect(list).toContainText("No announcements or filings stored for these companies");
  await list.getByRole("button", { name: "Alert me about notable announcements" }).click();
  await expect(page.getByRole("article", { name })).toContainText("You get an alert for new announcements on this list.");

  // Adding it again is refused.
  await list.getByLabel("Code", { exact: true }).fill(code.toLowerCase());
  await list.getByRole("button", { name: "Add to watchlist" }).click();
  await expect(list.getByRole("status")).toHaveText(`${code} is already on this watchlist.`);

  // Edit the note and target price.
  await list.getByText("Change or remove companies").click();
  const edit = list.getByRole("list", { name: "Change or remove" });
  await edit.getByRole("textbox", { name: `Note for ${code}` }).fill("Waiting for the feasibility study");
  await edit.getByRole("textbox", { name: `Target price for ${code}` }).fill("2.50");
  await edit.getByRole("button", { name: `Save ${code}` }).click();
  await expect(edit.getByRole("status")).toHaveText("Saved.");
  await page.reload();
  const reloaded = page.getByRole("article", { name }).getByRole("list", { name: "No buy price yet" });
  await expect(reloaded).toContainText("Waiting for the feasibility study");
  await expect(reloaded).toContainText("Your entry $1.25, target $2.50");

  // Search finds securities already in Orion; a second list can add it from the results.
  const second = `${name} B`;
  await page.getByText("Make another watchlist").click();
  await page.getByLabel("Watchlist name").fill(second);
  await page.getByRole("button", { name: "Create watchlist" }).click();
  const other = page.getByRole("article", { name: second });
  await other.getByLabel("Code or name").fill("example watch");
  await other.getByRole("button", { name: "Search" }).click();
  await page.getByRole("list", { name: "Search results" }).getByRole("button", { name: `Add ${code}` }).click();
  await expect(page.getByRole("article", { name: second }).getByRole("list", { name: "No buy price yet" })).toContainText(code);

  // Remove the item, then delete the list.
  const secondList = page.getByRole("article", { name: second });
  await secondList.getByText("Change or remove companies").click();
  await secondList.getByRole("button", { name: `Remove ${code}` }).click();
  await expect(secondList).toContainText("Nothing on this watchlist yet.");
  await secondList.getByText("Delete this watchlist").click();
  await secondList.getByRole("checkbox").check();
  await secondList.getByRole("button", { name: "Delete watchlist" }).click();
  await expect(page.getByRole("navigation", { name: "Your watchlists" })).not.toContainText(second);
});

test("import a CommSec watchlist CSV and a pasted list", async ({ page }) => {
  const name = `E2E import ${Date.now()}`;
  const [a, b, us] = [`R${stamp()}`, `S${stamp()}`, `U${stamp().replace(/\d/g, (d) => "ABCDEFGHIJ"[Number(d)]!)}`];
  await page.goto("/watchlists");
  await openNewList(page);
  await page.getByLabel("Watchlist name").fill(name);
  await page.getByRole("button", { name: "Create watchlist" }).click();
  const list = page.getByRole("article", { name });

  const header =
    "Code,Name,Exch.,Cur.,Last,Change,Chg. %,Pre/Post,Bid,Offer,Open,High,Low,Close,Volume,Industry,Sector,Status,Notes,Exercise Price,Contract Size,Open Interest (%),Expiry,Entry Price (editable),Target Price (editable),Date Added";
  const csv = [
    header,
    `${a},ALPHA EXAMPLE LTD,ASX,AUD,1.5,-0.01,-0.5,,1.4,1.6,1.5,1.55,1.45,1.51,"1,013,211",Materials,Materials,Closed,-,-,-,-,-,1.20,,28/10/2026`,
    `${b},BETA EXAMPLE PLC,ASX,AUD,2.5,0.01,0.4,,2.4,2.6,2.5,2.55,2.45,2.51,"13,211",Materials,Materials,Closed,-,-,-,-,-,,3.00,07/06/2025`,
  ].join("\r\n");
  await list.getByText("Import a list").click();
  await list.getByLabel("CSV file").setInputFiles({ name: "future buys.csv", mimeType: "text/csv", buffer: Buffer.from(`﻿${csv}`) });
  await list.getByRole("button", { name: "Preview" }).click();
  await expect(list.getByRole("status")).toHaveText("2 securities to add.");
  await expect(list.getByRole("table", { name: "Securities to import" })).toContainText("2026-10-28");
  await list.getByRole("button", { name: "Confirm import" }).click();
  // New codes have no sector yet, so the file's Sector column fills them (#187).
  await expect(list.getByRole("status")).toHaveText("Added 2 securities; sector set for 2 securities from the file.");

  const rows = list.getByRole("list", { name: "No buy price yet" }).getByRole("listitem");
  await expect(rows.filter({ hasText: a })).toContainText("Your entry $1.20");
  await expect(rows.filter({ hasText: b })).toContainText("target $3.00");
  await list.getByText("Change or remove companies").click();
  await expect(list.getByRole("list", { name: "Change or remove" }).getByRole("listitem", { name: a })).toContainText("Added 28 Oct");

  // Pasted list: one already on the list, one new US share, one code with no name (refused until named).
  await list.getByLabel("Source").selectOption("paste");
  await list.getByRole("textbox", { name: /Codes and names/ }).fill(`Code Company\n${a} Alpha\nNASDAQ:${us} Example US Inc\nZZ${stamp().slice(-2)}`);
  await list.getByRole("button", { name: "Preview" }).click();
  await expect(list.getByRole("status")).toHaveText("1 code needs a company name before importing.");
  await expect(list.getByRole("button", { name: "Confirm import" })).toHaveCount(0);
  await list.getByRole("textbox", { name: /Codes and names/ }).fill(`${a} Alpha\nNASDAQ:${us} Example US Inc`);
  await list.getByRole("button", { name: "Preview" }).click();
  await expect(list.getByRole("status")).toHaveText("1 security to add.");
  await list.getByRole("button", { name: "Confirm import" }).click();
  await expect(list.getByRole("status")).toHaveText("Added 1 security; 1 already on the list.");
  await expect(rows.filter({ hasText: us })).toContainText("Example US Inc");
});
