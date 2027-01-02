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

test("a company Claude researched that ollie does not watch shows its sector and draft score, and opens to everything drafted", async ({ page }) => {
  const code = securityCode("Y");
  const userId = process.env.ORION_E2E_USER_ID!;
  const today = new Date().toISOString().slice(0, 10);
  const name = `Unwatched ${code} Ltd`;
  const client = postgres(process.env.DATABASE_URL!, { max: 1 });
  try {
    const [security] = await client<{ id: string }[]>`
      insert into securities (exchange_id, ticker, name, type, currency) select id, ${code}, ${name}, 'stock', 'AUD' from exchanges where code = 'ASX' returning id`;
    await client`insert into security_sectors (user_id, security_id, sector) values (${userId}, ${security!.id}, 'Materials')`;
    await client`insert into prices_daily (security_id, date, close, currency, provider, licence, retrieved_at) values (${security!.id}, ${today}, 7.5, 'AUD', 'test', 'personal', now())`;
    const db = drizzle(client, { schema });
    const save = async (tool: string, input: unknown) => {
      const outcome = await runTool(ORION_TOOLS.find((t) => t.name === tool)!, { db, userId, origin: "http://localhost", now: new Date() }, input);
      expect(outcome).toMatchObject({ ok: true });
    };
    const ref = { exchange: "ASX", code, name } as const;
    await save("save_research_draft", { file: JSON.stringify({ ...exampleResearchFile(), security: ref }) });
    await save("save_valuation_draft", { security: `ASX:${code}`, inputs: { ...exampleValuationInputs, currency: "AUD" } });
    await save("save_bear_case", { file: JSON.stringify({ ...exampleBearCaseFile(), security: ref }) });
    await save("save_score_draft", {
      security: `ASX:${code}`,
      kind: "opportunity",
      templateId: "opportunity",
      judgements: ["surprise_record", "revisions", "catalyst_strength", "independent_confirmation", "portfolio_fit"].map((key) => ({ key, score: 7.5, reason: "Made-up." })),
    });
  } finally {
    await client.end();
  }

  await page.setViewportSize({ width: 390, height: 664 });
  await page.goto("/research");
  const section = page.getByRole("region", { name: "Not on your watchlist" });
  const row = section.getByRole("link", { name: new RegExp(name) });
  await expect(row).toContainText(`${code} · Materials`);
  await expect(row).toContainText(/\d{2}\s*Draft score/);
  await expect(page.getByRole("list", { name: "Your companies" }).getByRole("link", { name: new RegExp(name) })).toHaveCount(0);
  const axe = await (await axeBuilder(page)).analyze();
  expect(axe.violations).toEqual([]);

  await row.click();
  await expect(page.getByRole("heading", { level: 1 })).toContainText(name);
  await expect(page.getByText(`ASX: ${code} · Materials`)).toBeVisible();
  await expect(page.getByRole("region", { name: "Is the price right?" })).toContainText("$17.31");
  await expect(page.getByRole("region", { name: "Is the price right?" })).toContainText("A draft valuation");
  await expect(page.getByRole("region", { name: "In short" })).toContainText("Draft report");
  await expect(page.getByRole("list", { name: "Coming up" })).toContainText(/results.*often earlier|expected but not confirmed/);
  await expect(page.getByRole("list", { name: "Scores" })).toContainText(/\d{2} of 100/);
  await expect(page.getByRole("link", { name: /Check what Claude prepared/ })).toContainText("A report, a valuation, the case against it and a score.");
  await expect(page.getByRole("region", { name: /^Your reasons/ })).toHaveCount(0);
  await expect(page.getByRole("link", { name: /Check what Claude prepared/ })).toHaveAttribute("href", /^\/research\/waiting#company-/);

  // Its waiting work opens at this company, however many others wait.
  const companyUrl = page.url();
  await page.getByRole("link", { name: /Check what Claude prepared/ }).click();
  const waiting = page.getByRole("list", { name: "Company by company" }).getByRole("listitem").filter({ hasText: name });
  await expect(waiting.getByRole("heading", { name, exact: true })).toBeInViewport();
  await expect(waiting).toContainText(/Draft score\s*\d{2}/);
  await expect(waiting.getByRole("button", { name: "Accept all 4" })).toBeVisible();

  // Today and Discover lead to the same finds.
  await page.goto("/");
  await expect(page.getByRole("region", { name: "Orion's picks" })).toContainText("Best new finds");
  await page.goto("/research/discover");
  await expect(page.getByRole("link", { name: /Claude researched/ })).toHaveAttribute("href", "/research#not-on-your-watchlist");
  await page.goto(companyUrl);

  const tabs = page.getByRole("navigation", { name: "Parts of this company" });
  await tabs.getByRole("link", { name: "Value" }).click();
  await expect(page.getByRole("region", { name: "What it is worth" })).toContainText("$17.31");
  await tabs.getByRole("link", { name: "Scores" }).click();
  const scored = page.getByRole("region", { name: "Opportunity", exact: true });
  await expect(scored).toContainText("Draft. It counts once you accept it.");
  await scored.getByRole("list", { name: "Opportunity, part by part" }).getByText("Catalysts and timing").click();
  await expect(scored).toContainText("Claude's judgement: Made-up.");
  await expect(page.getByRole("region", { name: "What's missing" })).toContainText("That becomes 85% once you accept what is ready.");
  expect((await (await axeBuilder(page)).analyze()).violations).toEqual([]);

  // One press puts it on a watchlist, and it moves out of the section.
  await tabs.getByRole("link", { name: "Overview" }).click();
  await page.getByRole("button", { name: "Add to watchlist" }).click();
  await expect(page.getByRole("form", { name: "Add to a watchlist" }).getByRole("status")).toHaveText("Added.");
  await page.goto("/research");
  await expect(page.getByRole("list", { name: "Your companies" }).getByRole("link", { name: new RegExp(name) })).toBeVisible();
  await expect(section.getByRole("link", { name: new RegExp(name) })).toHaveCount(0);
});
