import AxeBuilder from "@axe-core/playwright";
import { expect, test } from "@playwright/test";
import postgres from "postgres";

// Needs the e2e database (scripts/e2e/setup-database.sh). Made-up company only.
test.skip(!process.env.DATABASE_URL, "No database for end-to-end tests in this environment");

test("a quality score is saved from judgements and shown with its grade (D-041)", async ({ page }) => {
  const code = `SQ${String(Math.floor(Math.random() * 1e4)).padStart(4, "0")}`;
  const sql = postgres(process.env.DATABASE_URL!, { max: 1 });
  let securityId: string;
  try {
    const [sec] = await sql<{ id: string }[]>`
      insert into securities (exchange_id, ticker, name, type, currency)
      select id, ${code}, 'Score Test Ltd (made-up)', 'stock', 'AUD' from exchanges where code = 'ASX' returning id`;
    securityId = sec!.id;
  } finally {
    await sql.end();
  }

  await page.goto(`/research/security/${securityId}`);
  const section = page.getByRole("region", { name: "Scores" });
  await expect(section).toContainText("No scores yet.");
  await section.getByText("Score quality", { exact: true }).click();
  const form = section.getByRole("form", { name: "Score quality" });
  await form.getByLabel("Competitive advantage").selectOption("7.5");
  await form.getByLabel("Reason").fill("Made-up: switching costs");
  await form.getByRole("button", { name: "Save quality score" }).click();
  // No statements and one judgement: too little evidence for a total.
  await expect(form.getByRole("status")).toHaveText("Saved. Not enough evidence for a total yet (grade D).");
  await expect(section).toContainText("No total");
  await expect(section).toContainText("grade D");
  const axe = await new AxeBuilder({ page }).include('section[aria-labelledby="scores"]').analyze();
  expect(axe.violations).toEqual([]);
});

test("an opportunity score says what Orion cannot measure yet and saves the judgements (D-041)", async ({ page }) => {
  const code = `SO${String(Math.floor(Math.random() * 1e4)).padStart(4, "0")}`;
  const sql = postgres(process.env.DATABASE_URL!, { max: 1 });
  let securityId: string;
  try {
    const [sec] = await sql<{ id: string }[]>`
      insert into securities (exchange_id, ticker, name, type, currency)
      select id, ${code}, 'Opportunity Test Ltd (made-up)', 'stock', 'AUD' from exchanges where code = 'ASX' returning id`;
    securityId = sec!.id;
  } finally {
    await sql.end();
  }

  await page.goto(`/research/security/${securityId}`);
  const section = page.getByRole("region", { name: "Scores" });
  await section.getByText("Score opportunity", { exact: true }).click();
  // No valuation or prices: each measured factor says why it is missing.
  await expect(section.getByRole("list", { name: "Factors Orion cannot measure yet" })).toContainText("No valuation yet.");
  const form = section.getByRole("form", { name: "Score opportunity" });
  await form.getByLabel("Dated catalysts in the next 12 months").selectOption("5");
  await form.getByLabel("Reason").fill("Made-up: results in February");
  await form.getByRole("button", { name: "Save opportunity score" }).click();
  await expect(form.getByRole("status")).toHaveText("Saved. Not enough evidence for a score yet.");
  await expect(section).toContainText("Not enough evidence");
  const axe = await new AxeBuilder({ page }).include('section[aria-labelledby="scores"]').analyze();
  expect(axe.violations).toEqual([]);
});
