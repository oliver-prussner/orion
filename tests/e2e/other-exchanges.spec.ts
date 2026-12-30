import { expect, test } from "@playwright/test";
import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";
import { ORION_TOOLS, runTool } from "@/core/ai/tools";
import * as schema from "@/core/db/schema";
import { exampleBearCaseFile } from "@/core/research/fixtures/example-bear-case";
import { exampleResearchFile } from "@/core/research/fixtures/example-report";
import { exampleValuationInputs } from "@/core/valuation/example-inputs";
import { securityCode } from "./codes";

// Needs the e2e database (scripts/e2e/setup-database.sh). Made-up company and figures only.
test.skip(!process.env.DATABASE_URL, "No database for end-to-end tests in this environment");

test("a London company's case is read, opened and accepted like any other (D-166)", async ({ page }) => {
  const code = securityCode("LN");
  const userId = process.env.ORION_E2E_USER_ID!;
  const name = `London ${code} plc`;
  const ref = { exchange: "LSE", code, name } as const;
  const client = postgres(process.env.DATABASE_URL!, { max: 1 });
  const db = drizzle(client, { schema });
  const save = async (tool: string, input: unknown) => {
    const outcome = await runTool(ORION_TOOLS.find((t) => t.name === tool)!, { db, userId, origin: "http://localhost", now: new Date() }, input);
    if (!outcome.ok) throw new Error(JSON.stringify(outcome));
    return outcome.result as { reviewAt: string };
  };
  try {
    await save("save_research_draft", { file: JSON.stringify({ ...exampleResearchFile(), security: ref }) });
    const valuation = await save("save_valuation_draft", { security: `LSE:${code}`, inputs: { ...exampleValuationInputs, currency: "GBP" } });
    await save("save_bear_case", { file: JSON.stringify({ ...exampleBearCaseFile(), security: ref }) });

    // The valuation form opens the draft in pounds.
    const form = new URL(valuation.reviewAt);
    await page.goto(form.pathname + form.search);
    await expect(page.getByRole("main")).toContainText(name);
    await expect(page.getByRole("main")).toContainText("GBP");

    await page.goto("/research/waiting");
    const card = page.getByRole("list", { name: "Company by company" }).getByRole("listitem").filter({ hasText: name });
    await expect(card).toContainText("17.31");
    await card.getByRole("button", { name: "Accept all 3" }).click();
    await expect(card.getByRole("paragraph").filter({ hasText: `${name}: report, valuation and case against it accepted.` }).last()).toBeInViewport();

    // Its own page says that no price comes, instead of promising one.
    await page.goto(`/research/security/${form.searchParams.get("security")}`);
    const main = page.getByRole("main");
    await expect(main).toContainText("the price it was valued at. Orion has no newer one.");
    await expect(main).toContainText("Orion collects no news or prices for LSE companies");
  } finally {
    await client.end();
  }
});
