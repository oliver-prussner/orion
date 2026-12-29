import { expect, test } from "@playwright/test";
import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";
import { ORION_TOOLS, runTool } from "@/core/ai/tools";
import * as schema from "@/core/db/schema";
import { exampleBearCaseFile } from "@/core/research/fixtures/example-bear-case";
import { exampleResearchFile } from "@/core/research/fixtures/example-report";
import { exampleValuationInputs } from "@/core/valuation/example-inputs";
import { axeBuilder } from "./axe";
import { securityCode } from "./codes";

// Needs the e2e database (scripts/e2e/setup-database.sh). Made-up company and figures only.
test.skip(!process.env.DATABASE_URL, "No database for end-to-end tests in this environment");

test("a new company's whole case is read on one card and accepted with one button", async ({ page }) => {
  const code = securityCode("RC");
  const userId = process.env.ORION_E2E_USER_ID!;
  const today = new Date().toISOString().slice(0, 10);
  const client = postgres(process.env.DATABASE_URL!, { max: 1 });
  try {
    const [security] = await client<{ id: string }[]>`
      insert into securities (exchange_id, ticker, name, type, currency)
      select id, ${code}, 'Ready Case Ltd', 'stock', 'AUD' from exchanges where code = 'ASX' returning id`;
    await client`insert into idea_steps (user_id, security_id, stage, reason, source, occurred_on) values (${userId}, ${security!.id}, 'spotted', 'Made-up idea', 'Made-up list', ${today})`;
    await client`insert into prices_daily (security_id, date, close, currency, provider, licence, retrieved_at) values (${security!.id}, ${today}, 7.5, 'AUD', 'test', 'personal', now())`;
    const db = drizzle(client, { schema });
    const save = async (name: string, input: unknown) => {
      const outcome = await runTool(ORION_TOOLS.find((t) => t.name === name)!, { db, userId, origin: "http://localhost", now: new Date() }, input);
      expect(outcome).toMatchObject({ ok: true });
    };
    const ref = { exchange: "ASX", code, name: "Ready Case Ltd" } as const;
    await save("save_research_draft", { file: JSON.stringify({ ...exampleResearchFile(), security: ref }) });
    await save("save_valuation_draft", { security: `ASX:${code}`, inputs: { ...exampleValuationInputs, currency: "AUD" } });
    await save("save_bear_case", { file: JSON.stringify({ ...exampleBearCaseFile(), security: ref }) });
    await save("save_score_draft", { security: `ASX:${code}`, kind: "quality", templateId: "quality-standard", judgements: [{ key: "pricing_power", score: 7.5, reason: "Made-up." }] });
    await save("save_score_draft", { security: `ASX:${code}`, kind: "opportunity", templateId: "opportunity", judgements: [{ key: "portfolio_fit", score: 7.5, reason: "Made-up." }] });
  } finally {
    await client.end();
  }

  await page.setViewportSize({ width: 390, height: 664 });
  await page.goto("/research/discover");
  await page.getByRole("list", { name: "New companies ready for you" }).getByRole("link").click();
  await expect(page).toHaveURL(/\/research\/waiting#ready-cases$/);
  const card = page.getByRole("list", { name: "New companies ready for you" }).getByRole("listitem").filter({ hasText: code });
  // The answer's three facts are in sight, and the reading is one press away.
  await expect(card).toContainText("Worth vs price+131%");
  await expect(card).toContainText("Case againstModerate");
  await expect(card.getByRole("button", { name: /^Dismiss / })).toBeVisible();
  await card.getByText("Read it first").click();
  await expect(card).toContainText("Most likely$17.31");
  await expect(card).toContainText("Last price $7.50");
  await expect(card).toContainText("The case against it (moderate)");
  const axe = await (await axeBuilder(page)).include('ul[aria-labelledby="ready-cases"]').analyze();
  expect(axe.violations).toEqual([]);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  await card.getByRole("button", { name: "Accept it all" }).click();
  await expect(card).toContainText("Orion's verdict:");
  // The same card says what the price would have to do for it to be a pick.
  await expect(card).toContainText("one of Orion's picks");
  await expect(card.getByRole("link", { name: "Record what you decide" })).toBeVisible();
  await expect(card.getByRole("button")).toHaveCount(0);
});
