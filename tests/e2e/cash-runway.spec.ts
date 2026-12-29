import { axeBuilder } from "./axe";
import { expect, test } from "@playwright/test";
import postgres from "postgres";
import { buildPdf } from "../../src/core/sources/testing/build-pdf";
import { securityCode } from "./codes";

// Needs the e2e database (scripts/e2e/setup-database.sh). Made-up explorer and figures only.
test.skip(!process.env.DATABASE_URL, "No database for end-to-end tests in this environment");

test("cash runway: enter an Appendix 5B quarter and see runway and the dilution note", async ({ page }) => {
  const code = securityCode("R");
  const sql = postgres(process.env.DATABASE_URL!, { max: 1 });
  let securityId: string;
  try {
    const [security] = await sql<{ id: string }[]>`
      insert into securities (exchange_id, ticker, name, type, currency)
      select id, ${code}, 'Runway Test Ltd', 'stock', 'AUD' from exchanges where code = 'ASX' returning id`;
    securityId = security!.id;
  } finally {
    await sql.end();
  }

  await page.goto(`/research/security/${securityId}?show=research#runway`);
  const section = page.getByRole("region", { name: "Cash runway and dilution" });
  await section.getByText("Add a quarter").click();
  const form = section.getByRole("form", { name: "Add a quarterly cash flow report" });
  await form.getByLabel("Quarter ended").fill("2026-09-30");
  await form.getByLabel("Cash at quarter end").fill("6000");
  await form.getByLabel("Net operating cash flow").fill("-500");
  await form.getByLabel("Net investing cash flow").fill("-1500");
  await form.getByLabel("Source", { exact: true }).fill("Appendix 5B, September 2026 quarter");
  await form.getByRole("button", { name: "Save quarter" }).click();
  await expect(form.getByRole("status")).toHaveText("Quarter saved.");

  // Burn 2,000,000 a quarter against 6,000,000 of cash.
  await expect(section.getByText("burn AUD 2,000,000, funding AUD 6,000,000, runway 3.0 quarters")).toBeVisible();
  await expect(section.getByText("Add shares on issue to the latest report to estimate dilution.")).toBeVisible();
  await expect(section.getByRole("table", { name: "Saved quarterly cash flow reports" })).toContainText("Appendix 5B, September 2026 quarter");

  const axe = await (await axeBuilder(page)).withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"]).analyze();
  expect(axe.violations).toEqual([]);

  // The explorer valuation form starts from this quarter: cash 6 (millions), 8m needed for four quarters, so 2 to raise.
  await page.goto(`/valuation?code=${code}&exchange=ASX`);
  await page.getByRole("navigation", { name: "Valuation method" }).getByRole("link", { name: /^Explorer/ }).click();
  const explorer = page.getByRole("form", { name: "Explorer valuation" });
  await expect(explorer.locator('[name="cash"]')).toHaveValue("6");
  await expect(explorer.locator('[name="fundingNeeded"]')).toHaveValue("2");
  await expect(explorer.locator('[name="balanceSource"]')).toHaveValue("Appendix 5B, quarter ended 2026-09-30: Appendix 5B, September 2026 quarter");
});

test("cash runway: read the figures from a lodged 5B PDF, check and save", async ({ page }) => {
  const code = securityCode("RP");
  const sql = postgres(process.env.DATABASE_URL!, { max: 1 });
  let securityId: string;
  try {
    const [security] = await sql<{ id: string }[]>`
      insert into securities (exchange_id, ticker, name, type, currency)
      select id, ${code}, 'Runway PDF Test Ltd', 'stock', 'AUD' from exchanges where code = 'ASX' returning id`;
    securityId = security!.id;
  } finally {
    await sql.end();
  }
  // A made-up 5B in the layout of lodged reports.
  const lines = [
    "Appendix 5B Mining exploration entity or oil and gas exploration entity quarterly cash flow report",
    "Name of entity Runway PDF Test Ltd ABN Quarter ended (“current quarter”) 11 222 333 444 31 December 2025",
    "Consolidated statement of cash flows Current quarter $A’000 Year to date $A’000",
    "1.9 Net cash from / (used in) operating activities (1,234) (2,468)",
    "2.6 Net cash from / (used in) investing activities (56) (78)",
    "3.10 Net cash from / (used in) financing activities - 9,000",
    "4.6 Cash and cash equivalents at end of period 7,710 7,710",
    "7.5 Unused financing facilities available at quarter end -",
    "8.7 Estimated quarters of funding available (item 8.6 divided by item 8.3) 6.0",
  ];
  const pdf = buildPdf(lines.map((text, i) => ({ text, x: 20, y: 800 - i * 14 })));

  await page.goto(`/research/security/${securityId}?show=research#runway`);
  const section = page.getByRole("region", { name: "Cash runway and dilution" });
  await section.getByText("Add a quarter").click();
  const reader = section.getByRole("form", { name: "Read figures from a 4C or 5B PDF" });
  await reader.getByLabel(/Read the figures from the lodged PDF/).setInputFiles({ name: "5b.pdf", mimeType: "application/pdf", buffer: Buffer.from(pdf) });
  await reader.getByRole("button", { name: "Read figures" }).click();
  await expect(reader.getByRole("status")).toContainText("Figures read from Appendix 5B for the quarter ended 31 Dec 2025");

  const form = section.getByRole("form", { name: "Add a quarterly cash flow report" });
  await expect(form.getByLabel("Quarter ended")).toHaveValue("2025-12-31");
  await expect(form.getByLabel("Net operating cash flow")).toHaveValue("-1234");
  await expect(form.getByLabel("Cash at quarter end")).toHaveValue("7710");
  await form.getByRole("button", { name: "Save quarter" }).click();
  await expect(form.getByRole("status")).toHaveText("Quarter saved.");
  await expect(section.getByText("burn AUD 1,290,000, funding AUD 7,710,000, runway 6.0 quarters")).toBeVisible();
});
