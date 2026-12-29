import { expect, test } from "@playwright/test";
import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";
import { ORION_TOOLS, runTool } from "@/core/ai/tools";
import * as schema from "@/core/db/schema";
import { exampleBearCaseFile } from "@/core/research/fixtures/example-bear-case";
import { exampleResearchFile } from "@/core/research/fixtures/example-report";
import { exampleStatementsFile } from "@/core/statements/fixtures/example-statements";
import { exampleValuationInputs } from "@/core/valuation/example-inputs";
import { axeBuilder } from "./axe";
import { securityCode } from "./codes";

// Needs the e2e database (scripts/e2e/setup-database.sh). Made-up company and figures only.
test.skip(!process.env.DATABASE_URL, "No database for end-to-end tests in this environment");

test("everything Claude prepared is on one screen, reached from Today, with one press for each", async ({ page }) => {
  const code = securityCode("W");
  const userId = process.env.ORION_E2E_USER_ID!;
  const name = `Waiting ${code} Ltd`;
  const ref = { exchange: "ASX", code, name } as const;
  const client = postgres(process.env.DATABASE_URL!, { max: 1 });
  const db = drizzle(client, { schema });
  const save = async (tool: string, input: unknown) => {
    const outcome = await runTool(ORION_TOOLS.find((t) => t.name === tool)!, { db, userId, origin: "http://localhost", now: new Date() }, input);
    expect(outcome).toMatchObject({ ok: true });
  };
  try {
    await client`insert into securities (exchange_id, ticker, name, type, currency) select id, ${code}, ${name}, 'stock', 'AUD' from exchanges where code = 'ASX'`;
    await save("save_research_draft", { file: JSON.stringify({ ...exampleResearchFile(), security: ref }) });
    await save("save_valuation_draft", { security: `ASX:${code}`, inputs: { ...exampleValuationInputs, currency: "AUD" } });
    await save("save_bear_case", { file: JSON.stringify({ ...exampleBearCaseFile(), security: ref }) });
    await save("save_statements", { file: JSON.stringify({ ...exampleStatementsFile(), company: ref }) });
    await save("save_score_draft", { security: `ASX:${code}`, kind: "quality", templateId: "quality-standard", judgements: [{ key: "pricing_power", score: 7.5, reason: "Made-up." }] });
    await save("save_link_drafts", { security: `ASX:${code}`, links: [{ relation: "exposed-to", otherKind: "theme", other: `Made-up theme ${code}`, category: "speculation", note: "Made-up." }] });

    await page.setViewportSize({ width: 390, height: 664 });
    await page.goto("/");
    await page.getByRole("list", { name: "To do" }).getByRole("link", { name: /Approve what Claude prepared/ }).click();
    await expect(page).toHaveURL(/\/research\/waiting$/);

    const card = page.getByRole("list", { name: "Company by company" }).getByRole("listitem").filter({ hasText: name });
    const row = card.getByRole("heading", { name, exact: true });
    await expect(row).toBeVisible();
    // Both answers and what they need are in sight without opening the card.
    await expect(card.getByRole("button", { name: "Accept all 5" })).toBeVisible();
    await expect(card).toContainText("Case againstModerate");
    await expect(card).toContainText("likely worth $17.31");
    await card.getByText("Read it first").click();
    await expect(card).toContainText("Most likely$17.31");
    await expect(card).toContainText("The case against it (moderate)");
    await expect(card.getByRole("link", { name: "Report", exact: true })).toBeVisible();
    await expect(card.getByRole("link", { name: "Scores and reasons" })).toBeVisible();
    await card.getByText(/^Accounts copied from its report/).click();
    await expect(card.getByRole("link", { name: "open the report" })).toBeVisible();
    // Nothing of this company is asked for a second time further down.
    await expect(page.getByRole("region", { name: "Company accounts" }).filter({ hasText: code })).toHaveCount(0);
    await expect(page.getByRole("list", { name: "Score proposals" }).filter({ hasText: code })).toHaveCount(0);
    await expect(page.getByRole("list", { name: "Proposed links" })).toContainText(`Made-up theme ${code}`);
    const axe = await (await axeBuilder(page)).analyze();
    expect(axe.violations).toEqual([]);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);

    // Dismissed with one press, taken back with another, and later from the list at the foot (D-143).
    await card.getByRole("button", { name: `Dismiss ${name}` }).click();
    const gone = card.getByText(`${name} dismissed.`);
    await expect(gone).toBeInViewport();
    await card.getByRole("button", { name: "Undo" }).click();
    await expect(gone).toBeHidden();
    await card.getByRole("button", { name: `Dismiss ${name}` }).click();
    await expect(gone).toBeVisible();
    await page.reload();
    const dismissed = page.getByRole("list", { name: "Dismissed" }).getByRole("listitem").filter({ hasText: name });
    await expect(dismissed).toBeVisible();
    await expect(card).toHaveCount(0);
    await dismissed.getByRole("button", { name: "Ask me again" }).click();
    await expect(dismissed).toHaveCount(0);

    await card.getByRole("button", { name: "Accept all 5" }).click();
    await expect(card.getByRole("paragraph").filter({ hasText: `${name}: accounts, report, valuation, case against it and score accepted.` }).last()).toBeInViewport();
    const links = page.getByRole("region", { name: "Links between companies" });
    await links.getByRole("button", { name: /^Add (it|all \d+)$/ }).click();
    await expect(links.getByRole("paragraph").filter({ hasText: /links? added\.$/i }).last()).toBeInViewport();

    await page.reload();
    await expect(page.getByText(`ASX: ${code}`)).toHaveCount(0);
    await expect(card).toHaveCount(0);
    await expect(page.getByText(`Made-up theme ${code}`)).toHaveCount(0);

    // Two newer reports: one press accepts the newest, with what both changed (D-125).
    for (const summary of ["A made-up company. This version adds a made-up customer.", "A made-up company with a new price. This version corrects a made-up price."]) {
      await save("save_research_draft", { file: JSON.stringify({ ...exampleResearchFile(), summary, security: ref }) });
    }
    await page.reload();
    const accept = card.getByRole("button", { name: "Accept", exact: true });
    await expect(row).toBeVisible();
    await expect(accept).toBeVisible();
    await card.getByText("Read it first").click();
    await card.getByText("What changed since the report you accepted").click();
    await expect(card).toContainText("Version 3: This version corrects a made-up price.");
    await expect(card).toContainText("Version 2: This version adds a made-up customer.");
    await accept.click();
    await expect(card.getByRole("paragraph").filter({ hasText: `${name}: newer report accepted.` }).last()).toBeInViewport();
    await page.reload();
    await expect(card).toHaveCount(0);
  } finally {
    await client.end();
  }
});
