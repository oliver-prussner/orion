import { axeBuilder } from "./axe";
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

  await page.goto(`/research/security/${securityId}?show=scores`);
  const section = page.getByRole("region", { name: "Scores" });
  await expect(section).toContainText("Not scored yet.");
  await section.getByText("Score quality", { exact: true }).click();
  const form = section.getByRole("form", { name: "Score quality" });
  await form.getByLabel("Competitive advantage").selectOption("7.5");
  await form.getByLabel("Reason").fill("Made-up: switching costs");
  await form.getByRole("button", { name: "Save quality score" }).click();
  // No statements and one judgement: too little evidence for a total.
  await expect(form.getByRole("status")).toHaveText("Saved. Not enough evidence for a total yet (grade D).");
  await expect(section).toContainText("Not enough evidence for a score yet");
  await expect(section).toContainText("confidence D on a scale of A to D");
  // What it lacks, who can fill it, and what each fact is worth (D-084).
  const missing = section.getByRole("region", { name: "What's missing" });
  await expect(missing).toContainText("5% of the quality score is backed by evidence. A score needs 50%.");
  await missing.getByText("For Claude to research").click();
  await expect(missing).toContainText("Governance");
  await expect(missing).not.toContainText("Competitive advantage");
  const axe = await (await axeBuilder(page)).include("#scores").analyze();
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

  await page.goto(`/research/security/${securityId}?show=scores`);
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
  const axe = await (await axeBuilder(page)).include("#scores").analyze();
  expect(axe.violations).toEqual([]);
});

test("score proposals from the connector can all be saved with one button", async ({ page }) => {
  const code = `SD${String(Math.floor(Math.random() * 1e4)).padStart(4, "0")}`;
  const sql = postgres(process.env.DATABASE_URL!, { max: 1 });
  let draftId: string;
  try {
    const [sec] = await sql<{ id: string }[]>`
      insert into securities (exchange_id, ticker, name, type, currency)
      select id, ${code}, 'Draft Score Ltd (made-up)', 'stock', 'AUD' from exchanges where code = 'ASX' returning id`;
    const [draft] = await sql<{ id: string }[]>`
      insert into score_drafts (user_id, security_id, kind, template_id, judgements, metrics, source)
      values (${process.env.ORION_E2E_USER_ID!}, ${sec!.id}, 'quality', 'quality-standard',
        ${sql.json({ pricing_power: { score: 7.5, reason: "Made-up: raised prices" } })}, ${sql.json({})}, 'Claude via the Orion connector')
      returning id`;
    draftId = draft!.id;
  } finally {
    await sql.end();
  }

  await page.setViewportSize({ width: 390, height: 664 }); // a phone, where the result used to be off the screen
  await page.goto("/research/waiting");
  const waiting = page.getByRole("region", { name: "Scores", exact: true });
  const proposals = waiting.getByRole("list", { name: "Score proposals" });
  await expect(proposals.getByRole("listitem").filter({ hasText: `ASX:${code}` })).toContainText("quality");
  await waiting.getByRole("button", { name: /^Save (all \d+ as my scores|as my score)$/ }).click();
  await expect(waiting.getByRole("paragraph").filter({ hasText: /Orion's picks now use (it|them)\.$/ }).last()).toBeInViewport();
  await page.goto("/research");
  await expect(proposals.getByRole("listitem").filter({ hasText: `ASX:${code}` })).toHaveCount(0);
  await page.getByRole("heading", { name: "Your scores" }).click();
  await expect(page.getByRole("list", { name: "Scores you saved this week" })).toContainText("quality");

  const check = postgres(process.env.DATABASE_URL!, { max: 1 });
  try {
    const [row] = await check<{ status: string; used: boolean }[]>`select status, used_run_id is not null as used from score_drafts where id = ${draftId}`;
    expect(row).toEqual({ status: "used", used: true });
  } finally {
    await check.end();
  }
});
