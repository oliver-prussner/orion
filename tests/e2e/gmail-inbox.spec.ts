import { axeBuilder } from "./axe";
import { expect, test } from "@playwright/test";
import { buildPdf, syntheticNote } from "@/modules/portfolio/import/fixtures/synthetic-trade-confirmation";

// Needs the e2e database (scripts/e2e/setup-database.sh). Made-up contract note only.
test.skip(!process.env.DATABASE_URL, "No database for end-to-end tests in this environment");

test("a contract note sent by the Gmail script waits on Portfolio and imports once", async ({ page }) => {
  const stamp = String(Date.now());
  const code = `G${stamp.slice(-4)}`;
  const name = `Gmail ${stamp}`;

  // An account to import into.
  await page.goto("/portfolio/trades");
  await page.getByLabel("Account name").fill(name);
  await page.getByRole("button", { name: "Add account" }).click();
  await expect(page.getByRole("article", { name: new RegExp(name) })).toBeVisible();

  // Create a key; the script shown carries it and this site's address.
  await page.goto("/settings?show=connections");
  const section = page.getByRole("region", { name: "Contract notes from Gmail" });
  await section.getByText(/^Connect (another )?Gmail$/).click();
  await section.getByLabel("Key name").fill(`Script ${stamp}`);
  await section.getByRole("button", { name: "Create key and script" }).click();
  const script = await section.getByLabel("Script to paste into Google Apps Script").inputValue();
  const key = /const ORION_KEY = "([^"]+)"/.exec(script)![1]!;
  const url = /const ORION_URL = "([^"]+)"/.exec(script)![1]!;
  expect(url).toMatch(/\/api\/inbox\/contract-notes$/);

  // What the script sends. A wrong key is refused.
  const pdf = Buffer.from(buildPdf(syntheticNote({ code, confirmation: `8${stamp.slice(-7)}` }))).toString("base64");
  const body = { fileName: "note.pdf", pdfBase64: pdf, emailSubject: `CommSec - Bought units of ${code}`, emailDate: new Date().toISOString() };
  expect((await page.request.post(url, { data: body, headers: { Authorization: "Bearer orion_inbox_wrong" } })).status()).toBe(401);
  const sent = await page.request.post(url, { data: body, headers: { Authorization: `Bearer ${key}` } });
  expect(sent.status()).toBe(200);
  expect(await sent.json()).toMatchObject({ created: true, readable: true });

  await page.goto("/portfolio/trades");
  const inbox = page.getByRole("region", { name: "Contract notes from Gmail" });
  await expect(inbox).toContainText(code);
  const form = inbox.getByRole("form", { name: new RegExp(code) });
  await form.getByRole("combobox").selectOption({ label: name });
  await form.getByRole("button", { name: "Import" }).click();
  // Imported notes leave the list.
  await expect(inbox.getByRole("form", { name: new RegExp(code) })).toHaveCount(0);
  await page.reload();
  await expect(page.getByRole("article", { name: new RegExp(name) }).getByRole("table", { name: "Holdings" })).toContainText(code);

  // WCAG A/AA (issue #107) on the settings section.
  await page.goto("/settings?show=connections");
  const results = await (await axeBuilder(page)).withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"]).analyze();
  expect(results.violations.map((v) => v.id)).toEqual([]);
});
