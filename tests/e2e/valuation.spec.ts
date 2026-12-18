import AxeBuilder from "@axe-core/playwright";
import { expect, test } from "@playwright/test";
import postgres from "postgres";

// Needs the e2e database (scripts/e2e/setup-database.sh). Made-up company and figures only.
test.skip(!process.env.DATABASE_URL, "No database for end-to-end tests in this environment");

test("value a security with three scenarios, then save a second version", async ({ page }) => {
  const code = `V${String(Date.now()).slice(-4)}`;

  // The security joins Orion through a watchlist.
  await page.goto("/watchlists");
  const listName = `Valuation E2E ${Date.now()}`;
  await page.getByLabel("Watchlist name").fill(listName);
  await page.getByRole("button", { name: "Create watchlist" }).click();
  const list = page.getByRole("article", { name: listName });
  await expect(list).toBeVisible();
  await list.getByLabel("Code", { exact: true }).fill(code);
  await list.getByLabel("Company name").fill("Example Valuation Ltd");
  await list.getByRole("button", { name: "Add to watchlist" }).click();
  await expect(list.getByText(`Added ${code}.`)).toBeVisible();

  await page.goto("/valuation");
  await page.getByLabel("Code").fill(code);
  await page.getByRole("button", { name: "Open valuation" }).click();
  await expect(page.getByText("Not valued yet.")).toBeVisible();

  // The hand-worked example from the finance library: base case 17.31 per share.
  const fill = async (name: string, value: string) => page.locator(`[name="${name}"]`).fill(value);
  await fill("currency", "AUD");
  await fill("baseRevenue", "100");
  await fill("baseNetWorkingCapital", "10");
  await fill("debt", "30");
  await fill("cash", "10");
  await fill("sharesOutstanding", "10000000");
  await fill("years", "2");
  await fill("firstYear", "FY2027");
  for (const [s, growth, margin, g] of [
    ["bear", "0", "10", "2"],
    ["base", "10", "20", "2"],
    ["bull", "10", "20", "3"],
  ] as const) {
    await page.locator(`[name="${s}.growth"]`).fill(growth);
    await page.locator(`[name="${s}.margin"]`).fill(margin);
    await page.locator(`[name="${s}.tax"]`).fill("30");
    await page.locator(`[name="${s}.da"]`).fill("5");
    await page.locator(`[name="${s}.capex"]`).fill("5");
    await page.locator(`[name="${s}.nwc"]`).fill("10");
    await page.locator(`[name="${s}.discountRate"]`).fill("10");
    await page.locator(`[name="${s}.terminalValue"]`).fill(g);
  }
  await fill("price", "12");

  // A mistake is explained and the typed values stay.
  await page.locator('[name="bear.growth"]').fill("1, 2, 3");
  await page.getByRole("button", { name: "Value and save version" }).click();
  await expect(page.getByText(/give one value or one per year \(2\)/)).toBeVisible();
  await expect(page.locator('[name="baseRevenue"]')).toHaveValue("100");
  await page.locator('[name="bear.growth"]').fill("0");
  await page.getByRole("button", { name: "Value and save version" }).click();

  await expect(page.getByRole("heading", { name: /Version 1, as of/ })).toBeVisible();
  await expect(page.getByText("AUD 17.31").first()).toBeVisible();
  await expect(page.getByText("AUD 6.59").first()).toBeVisible();
  await expect(page.getByText("Margin of safety (base case): 30.7%")).toBeVisible();
  await expect(page.getByRole("table", { name: /Value per share by discount rate/ })).toContainText("17.31");
  const axe = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"]).analyze();
  expect(axe.violations.map((v) => v.id)).toEqual([]);

  // A second version needs a reason and keeps the first.
  await page.locator('[name="base.margin"]').fill("18");
  await page.getByLabel("What changed since the previous version").fill("Lower base margin");
  await page.getByRole("button", { name: "Value and save version" }).click();
  await expect(page.getByRole("heading", { name: /Version 2, as of/ })).toBeVisible();
  await expect(page.getByRole("region", { name: "Versions" }).getByRole("listitem")).toHaveCount(2);

  await page.goto("/valuation");
  await expect(page.getByRole("table", { name: "Latest valuation of each security" }).getByRole("row", { name: new RegExp(code) })).toContainText("v2");
});

test("choose a company's peers with reasons", async ({ page }) => {
  const stamp = String(Date.now()).slice(-4);
  const [subject, peerA, peerB] = [`S${stamp}`, `PA${stamp}`, `PB${stamp}`];

  await page.goto("/watchlists");
  const listName = `Peers E2E ${Date.now()}`;
  await page.getByLabel("Watchlist name").fill(listName);
  await page.getByRole("button", { name: "Create watchlist" }).click();
  const list = page.getByRole("article", { name: listName });
  await expect(list).toBeVisible();
  for (const code of [subject, peerA, peerB]) {
    await list.getByLabel("Code", { exact: true }).fill(code);
    await list.getByLabel("Company name").fill(`Example ${code} Ltd`);
    await list.getByRole("button", { name: "Add to watchlist" }).click();
    await expect(list.getByText(`Added ${code}.`)).toBeVisible();
  }

  await page.goto("/valuation");
  await page.getByLabel("Code").fill(subject);
  await page.getByRole("button", { name: "Open valuation" }).click();
  const peers = page.getByRole("region", { name: "Peers" });
  await expect(peers.getByText("No peers chosen yet.")).toBeVisible();

  // A code not in Orion is explained and nothing is saved.
  await peers.locator('[name="peers"]').fill(`${peerA} Same market\nZZZ9 Unknown`);
  await peers.getByRole("button", { name: "Save peers" }).click();
  await expect(page.getByRole("region", { name: "Peers" }).getByRole("alert")).toContainText("ASX:ZZZ9 is not in Orion yet");

  await page.getByRole("region", { name: "Peers" }).locator('[name="peers"]').fill(`${peerA} Same market\n${peerB} - Similar size`);
  await page.getByRole("region", { name: "Peers" }).locator('[name="notes"]').fill("Made-up peers for the test");
  await page.getByRole("region", { name: "Peers" }).getByRole("button", { name: "Save peers" }).click();
  const saved = page.getByRole("region", { name: "Peers" });
  await expect(saved.getByRole("listitem")).toHaveCount(2);
  await expect(saved.getByRole("listitem").first()).toContainText(`ASX:${peerA}`);
  await expect(saved.getByRole("listitem").nth(1)).toContainText("Similar size");
  await expect(saved.getByText("Made-up peers for the test", { exact: true }).first()).toBeVisible();
  await expect(saved.locator('[name="notes"]')).toHaveValue("Made-up peers for the test");
});

test("value a company against its peers' multiples and save the version", async ({ page }) => {
  const stamp = String(Date.now()).slice(-4);
  const codes = { target: `CT${stamp}`, p1: `C1${stamp}`, p2: `C2${stamp}`, p3: `C3${stamp}` };
  // Made-up statements and prices (the finance library's golden example): EV/revenue peers 2, 3, 1.
  const seed: [string, string, string, string, string, string][] = [
    // code, revenue, shares, debt, cash, price
    [codes.target, "1000", "100", "300", "100", "20"],
    [codes.p1, "50", "10", "0", "0", "10"],
    [codes.p2, "40", "10", "0", "0", "12"],
    [codes.p3, "80", "10", "0", "0", "8"],
  ];
  const sql = postgres(process.env.DATABASE_URL!, { max: 1 });
  try {
    for (const [code, revenue, shares, debt, cash, price] of seed) {
      const [security] = await sql<{ id: string }[]>`
        insert into securities (exchange_id, ticker, name, type, currency)
        select id, ${code}, ${`Example ${code} Ltd`}, 'stock', 'AUD' from exchanges where code = 'ASX' returning id`;
      const report = async (type: string, lines: [string, string][]) => {
        const [r] = await sql<{ id: string }[]>`
          insert into financial_reports (security_id, statement_type, fiscal_period, period_start, period_end, period_length, accounting_standard, currency, unit, provider, licence, retrieved_at)
          values (${security!.id}, ${type}, 'FY2025', '2024-07-01', '2025-06-30', 'annual', 'ifrs', 'AUD', 1, 'test', 'personal', now()) returning id`;
        for (const [i, [lineCode, value]] of lines.entries()) {
          await sql`insert into financial_line_items (report_id, code, label, value, position) values (${r!.id}, ${lineCode}, ${lineCode}, ${value}, ${i})`;
        }
      };
      await report("income", [
        ["revenue", revenue],
        ["diluted_shares", shares],
      ]);
      await report("balance_sheet", [
        ["long_term_debt", debt],
        ["cash", cash],
      ]);
      await sql`insert into prices_daily (security_id, date, close, currency, provider, licence, retrieved_at)
                values (${security!.id}, '2026-12-17', ${price}, 'AUD', 'test', 'personal', now())`;
    }
  } finally {
    await sql.end();
  }

  await page.goto("/valuation");
  await page.getByLabel("Code").fill(codes.target);
  await page.getByRole("button", { name: "Open valuation" }).click();
  const comparables = page.getByRole("region", { name: "Comparable companies" });
  await expect(comparables.getByText("Choose peers above")).toBeVisible();

  const peers = page.getByRole("region", { name: "Peers" });
  await peers.locator('[name="peers"]').fill(`${codes.p1} Same market\n${codes.p2} Same market\n${codes.p3} Same market`);
  await peers.getByRole("button", { name: "Save peers" }).click();
  await expect(page.getByRole("region", { name: "Peers" }).getByRole("listitem")).toHaveCount(3);

  // EV/revenue quartiles 1.5, 2, 2.5 x revenue 1000, less net debt 200, over 100 shares.
  const section = page.getByRole("region", { name: "Comparable companies" });
  await expect(section.getByText("Implied value: AUD 18.00")).toBeVisible();
  const row = section.getByRole("row", { name: /EV \/ revenue/ });
  await expect(row).toContainText("13.00 / 18.00 / 23.00");
  await expect(row).toContainText("10.0% vs median");
  await expect(new AxeBuilder({ page }).include("#comparables").analyze().then((r) => r.violations)).resolves.toEqual([]);

  await section.getByRole("button", { name: "Save comparables version" }).click();
  await expect(page.getByRole("region", { name: "Comparable companies" }).getByText(/Saved comparables value \(v1/)).toBeVisible();
  await expect(page.getByRole("list", { name: "Comparables versions" })).toContainText("AUD 13.00 to 23.00, mid 18.00 (3 peers)");
});

test("record reported results from stored statements and by hand", async ({ page }) => {
  const code = `R${String(Date.now()).slice(-5)}`;
  // Made-up statements: revenue 1,200m, EBIT 300m, operating cash flow 250m, capex 70m.
  const sql = postgres(process.env.DATABASE_URL!, { max: 1 });
  try {
    const [security] = await sql<{ id: string }[]>`
      insert into securities (exchange_id, ticker, name, type, currency)
      select id, ${code}, 'Results Test Ltd', 'stock', 'AUD' from exchanges where code = 'ASX' returning id`;
    for (const [type, lines] of [
      ["income", [["revenue", "1200"], ["operating_income", "300"]]],
      ["cash_flow", [["operating_cash_flow", "250"], ["capital_expenditure", "70"]]],
    ] as const) {
      const [r] = await sql<{ id: string }[]>`
        insert into financial_reports (security_id, statement_type, fiscal_period, period_start, period_end, period_length, accounting_standard, currency, unit, provider, licence, retrieved_at)
        values (${security!.id}, ${type}, 'FY2025', '2024-07-01', '2025-06-30', 'annual', 'ifrs', 'AUD', 1000000, 'test', 'personal', now()) returning id`;
      for (const [i, [lineCode, value]] of lines.entries()) {
        await sql`insert into financial_line_items (report_id, code, label, value, position) values (${r!.id}, ${lineCode}, ${lineCode}, ${value}, ${i})`;
      }
    }
  } finally {
    await sql.end();
  }

  await page.goto("/valuation");
  await page.getByLabel("Code").fill(code);
  await page.getByRole("button", { name: "Open valuation" }).click();
  const results = () => page.getByRole("region", { name: "Reported results" });
  await expect(results().getByText("No results recorded yet.")).toBeVisible();

  await results().getByRole("button", { name: "Record results from stored statements" }).click();
  await expect(results().getByRole("alert")).toHaveText("Recorded 3 new or changed results.");
  const row = results().getByRole("row", { name: /FY2025/ });
  await expect(row).toContainText("AUD 1200.0");
  await expect(row).toContainText("AUD 300.0");
  await expect(row).toContainText("AUD 180.0");
  await results().getByRole("button", { name: "Record results from stored statements" }).click();
  await expect(results().getByRole("alert")).toHaveText("Results are already up to date with the stored statements.");

  // A correction typed by hand becomes the current value; the earlier row is kept as history.
  await results().getByText("Enter a result by hand").click();
  await results().getByLabel("Year label").fill("FY2025");
  await results().getByLabel("Year end").fill("2025-06-30");
  await results().getByLabel("Measure").selectOption("ebit");
  await results().getByLabel("Amount (AUD millions)").fill("310");
  await results().getByLabel("Source").fill("Annual report restatement");
  await results().getByRole("button", { name: "Record result", exact: true }).click();
  await expect(results().getByRole("alert")).toHaveText("Result recorded.");
  await expect(results().getByRole("row", { name: /FY2025/ })).toContainText("AUD 310.0");
});
