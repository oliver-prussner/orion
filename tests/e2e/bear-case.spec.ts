import AxeBuilder from "@axe-core/playwright";
import { expect, test } from "@playwright/test";
import postgres from "postgres";
import { exampleBearCaseFile } from "@/core/research/fixtures/example-bear-case";
import { securityCode } from "./codes";

// Needs the e2e database (scripts/e2e/setup-database.sh). Made-up company only.
test.skip(!process.env.DATABASE_URL, "No database for end-to-end tests in this environment");

test("make bear case instructions, import, publish, and see it count for a buy", async ({ page }) => {
  const code = securityCode("B");
  const sql = postgres(process.env.DATABASE_URL!, { max: 1 });
  let securityId: string;
  try {
    const [row] = await sql<{ id: string }[]>`
      insert into securities (exchange_id, ticker, name, type, currency)
      select id, ${code}, 'Bear Test Ltd (made-up)', 'stock', 'AUD' from exchanges where code = 'ASX' returning id`;
    securityId = row!.id;
  } finally {
    await sql.end();
  }

  await page.goto(`/research/security/${securityId}`);
  const section = page.getByRole("region", { name: "Independent bear case" });
  await section.getByRole("button", { name: "Make bear case instructions" }).click();
  await expect(section.getByRole("textbox", { name: "Bear case instructions" })).toHaveValue(new RegExp(`ASX: ${code}`));

  const today = new Date().toISOString().slice(0, 10);
  const file = exampleBearCaseFile();
  file.security = { exchange: "ASX", code, name: "Bear Test Ltd (made-up)" };
  file.asOf = today;
  file.sources[0]!.retrievedOn = today;
  file.summary = `Made-up bear case ${Date.now()}.`;
  await section.getByLabel("Or paste the bear case").fill(JSON.stringify(file));
  await section.getByRole("button", { name: "Check bear case" }).click();
  await expect(section.getByRole("status")).toContainText("The file is valid");
  await section.getByRole("button", { name: "Import bear case as draft" }).click();

  await expect(page.getByRole("heading", { level: 1, name: "Bear case 1" })).toBeVisible();
  await expect(page.getByText("Moderate case against")).toBeVisible();
  await expect(page.getByRole("heading", { name: /Funding gap means heavy dilution/ })).toBeVisible();
  // The import navigates here from a Server Action and Next.js streams the <title> in after; check once it is there.
  await expect(page).toHaveTitle(/\S/);
  const axe = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"]).analyze();
  expect(axe.violations.map((v) => v.id)).toEqual([]);
  await page.getByRole("button", { name: "Publish bear case" }).click();
  await expect(page.getByText(/^Published \d{4}-\d{2}-\d{2} · as of/)).toBeVisible();

  // The bear case now counts: a buy is refused only for the missing valuation.
  await page.goto(`/research/security/${securityId}`);
  await expect(page.getByRole("region", { name: "Independent bear case" })).toContainText(/published .* Moderate case against/);
  await page.getByRole("combobox", { name: "Decision", exact: true }).selectOption("buy");
  await page.getByLabel("Reasons").fill("Testing the gate.");
  await page.getByRole("button", { name: "Record decision" }).click();
  const refusal = page.getByText(/^Not recorded\./);
  await expect(refusal).toContainText("Value the company first");
  await expect(refusal).not.toContainText("bear case");
  await expect(refusal).toContainText('say why in "Buy anyway"');

  // An override with a reason records the buy, keeps the reason with it and shows it (issue #252).
  await page.getByRole("combobox", { name: "Decision", exact: true }).selectOption("buy");
  await page.getByLabel("Reasons").fill("Testing the override.");
  await page.getByLabel(/^Buy anyway/).fill("Small top-up of an index-like holding.");
  await page.getByRole("button", { name: "Record decision" }).click();
  await expect(page.getByText("Decision recorded with the buy checks overridden.")).toBeVisible();
  await expect(page.getByRole("table", { name: "Decisions, newest first" })).toContainText("Buy checks overridden: Small top-up of an index-like holding.");
});
