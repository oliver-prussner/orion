import { axeBuilder } from "./axe";
import { expect, test } from "@playwright/test";
import postgres from "postgres";
import { securityCode } from "./codes";

// Needs the e2e database (scripts/e2e/setup-database.sh). Made-up company and figures only.
test.skip(!process.env.DATABASE_URL, "No database for end-to-end tests in this environment");

test("check a valuation's forecasts against a reported result and write a retrospective", async ({ page }) => {
  const code = securityCode("E");
  const sql = postgres(process.env.DATABASE_URL!, { max: 1 });
  let securityId: string;
  try {
    const [security] = await sql<{ id: string }[]>`
      insert into securities (exchange_id, ticker, name, type, currency)
      select id, ${code}, 'Retrospective Test Ltd', 'stock', 'AUD' from exchanges where code = 'ASX' returning id`;
    securityId = security!.id;
  } finally {
    await sql.end();
  }

  // Publish the hand-worked example valuation: FY2027 revenue bear 100m, base and bull 110m.
  await page.goto("/valuation");
  await page.getByLabel("Code", { exact: true }).fill(code);
  await page.getByRole("button", { name: "Open valuation" }).click();
  const fill = async (name: string, value: string) => page.locator(`[name="${name}"]`).fill(value);
  for (const [name, value] of [["currency", "AUD"], ["baseRevenue", "100"], ["baseNetWorkingCapital", "10"], ["debt", "30"], ["cash", "10"], ["sharesOutstanding", "10000000"], ["years", "2"], ["firstYear", "FY2027"], ["price", "12"]]) {
    await fill(name!, value!);
  }
  for (const [s, growth, margin, g] of [["bear", "0", "10", "2"], ["base", "10", "20", "2"], ["bull", "10", "20", "3"]] as const) {
    for (const [field, value] of [["growth", growth], ["margin", margin], ["tax", "30"], ["da", "5"], ["capex", "5"], ["nwc", "10"], ["discountRate", "10"], ["terminalValue", g]]) {
      await fill(`${s}.${field}`, value!);
    }
  }
  await page.getByRole("button", { name: "Value and save version" }).click();
  await expect(page.getByText(/Version 1, valued/)).toBeVisible();

  await page.goto(`/research/security/${securityId}?show=value#forecasts-vs-results`);
  await page.getByText("Every year of the forecast").click();
  const forecasts = page.getByRole("table", { name: "Valuation v1 forecasts against reported results" });
  await expect(forecasts.getByRole("row", { name: /FY2027 Revenue/ })).toContainText("Not reported yet.");

  // Type the reported revenue from a (made-up) annual report.
  await page.getByRole("heading", { name: "Reported results" }).click();
  await page.getByText("Type a result from a report").click();
  const result = page.getByRole("form", { name: "Record a reported result" });
  await result.getByLabel("Financial year").fill("FY2027");
  await result.getByLabel("Period end").fill("2027-06-30");
  await result.getByLabel("Reported (millions)").fill("104.5");
  await result.getByLabel("Source").fill("FY2027 annual report, page 12");
  await result.getByRole("button", { name: "Record result" }).click();
  await expect(result.getByRole("status")).toHaveText("Result recorded.");

  // 104.5 against a base of 110 is 5.3% short, inside the 100-110 range.
  await expect(forecasts.getByRole("row", { name: /FY2027 Revenue/ })).toContainText("-5.3% against base, within range");
  await expect(page.getByText(/1 of 6 forecasts compared, 100% within the bear-to-bull range/)).toBeVisible();
  await expect(page.getByRole("table", { name: "Reported results, oldest year first" })).toContainText("FY2027 annual report, page 12");

  const retro = page.getByRole("form", { name: "Write a retrospective" });
  await page.getByRole("heading", { name: "What you learned" }).click();
  await page.getByText("Look back at a decision").click();
  await retro.getByLabel("What went right").fill("Revenue held up near the base case");
  await retro.getByLabel("Lessons").fill("The bear case was too gloomy");
  await retro.getByRole("button", { name: "Save retrospective" }).click();
  await expect(retro.getByRole("status")).toHaveText("Retrospective saved.");
  const entry = page.getByRole("list", { name: "Retrospectives, newest first" }).getByRole("listitem").first();
  await expect(entry).toContainText("Valuation v1");
  await expect(entry).toContainText("Lessons: The bear case was too gloomy");

  // The lesson becomes a change to the research checklist, which new instructions then include.
  const item = `Check customer concentration ${code}`;
  await page.goto("/research");
  await page.getByText("Your research checklist").click();
  const checklist = page.getByRole("form", { name: "Change the research checklist" });
  const existing = await checklist.getByLabel("Checklist, one item per line").inputValue();
  await checklist.getByLabel("Checklist, one item per line").fill(`${existing}\n${item}`.trim());
  await checklist.getByLabel("What changed and why").fill("The bear case missed customer concentration");
  const lesson = await checklist.locator("select[name=retrospectiveId] option", { hasText: `${code}, ` }).first().textContent();
  await checklist.getByLabel("Lesson behind the change").selectOption({ label: lesson! });
  await checklist.getByRole("button", { name: "Save as new checklist version" }).click();
  await expect(checklist.getByRole("status")).toContainText(/Checklist version \d+ saved/);
  await expect(page.getByRole("list", { name: "Current research checklist" })).toContainText(item);
  await page.getByText(/Checklist history/).click();
  await expect(page.getByRole("list", { name: "Checklist versions, newest first" }).getByRole("listitem").first()).toContainText(`From the lesson: ${code}, `);

  await page.getByText("Make instructions for Claude").click();
  await page.getByLabel("Code", { exact: true }).fill("EGX");
  await page.getByLabel("Company name").fill("Example Graphite Ltd");
  await page.getByRole("button", { name: "Make instructions" }).click();
  await expect(page.getByLabel("Research instructions")).toHaveValue(new RegExp(item));

  const axe = await (await axeBuilder(page)).withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"]).analyze();
  expect(axe.violations.map((v) => v.id)).toEqual([]);
});
