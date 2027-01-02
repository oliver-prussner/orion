import { axeBuilder } from "./axe";
import { expect, test } from "@playwright/test";
import { openNewList } from "./watchlist-form";
import postgres from "postgres";
import { securityCode } from "./codes";

// Needs the e2e database (scripts/e2e/setup-database.sh). Made-up company and figures only.
test.skip(!process.env.DATABASE_URL, "No database for end-to-end tests in this environment");

test("value a security with three scenarios, then save a second version", async ({ page }) => {
  const code = securityCode("V");

  // The security joins Orion through a watchlist.
  await page.goto("/watchlists");
  const listName = `Valuation E2E ${Date.now()}`;
  await openNewList(page);
  await page.getByLabel("Watchlist name").fill(listName);
  await page.getByRole("button", { name: "Create watchlist" }).click();
  const list = page.getByRole("article", { name: listName });
  await expect(list).toBeVisible();
  await list.getByText("Add one Orion doesn't know").click();
  await list.getByLabel("Code", { exact: true }).fill(code);
  await list.getByLabel("Company name").fill("Example Valuation Ltd");
  await list.getByRole("button", { name: "Add to watchlist" }).click();
  await expect(list.getByText(`Added ${code}.`)).toBeVisible();

  await page.goto("/valuation");
  await page.getByLabel("Code").fill(code);
  await page.getByRole("button", { name: "Open valuation" }).click();
  await expect(page.getByText(/Not valued yet\./)).toBeVisible();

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
  for (const [s, w] of [["bear", "25"], ["base", "50"], ["bull", "25"]] as const) await page.locator(`[name="weight.${s}"]`).fill(w);
  await page.getByLabel("Tier (your judgement)").selectOption("growth");
  await page.getByLabel("Why this tier").fill("Value depends on the second product line.");

  // A mistake is explained and the typed values stay.
  await page.locator('[name="bear.growth"]').fill("1, 2, 3");
  await page.getByRole("button", { name: "Value and save version" }).click();
  await expect(page.getByText(/give one value or one per year \(2\)/)).toBeVisible();
  await expect(page.locator('[name="baseRevenue"]')).toHaveValue("100");
  await page.locator('[name="bear.growth"]').fill("0");
  await page.getByRole("button", { name: "Value and save version" }).click();

  await expect(page.getByText(/Version 1, valued/)).toBeVisible();
  // The base case shows first; a tap on another case swaps the figure and what it assumes.
  const worth = page.getByRole("region", { name: "What a share is worth" });
  await expect(worth.locator('[aria-live="polite"]')).toContainText("$17.31");
  await expect(worth).toContainText("44.2% more than the price of $12.00");
  await worth.getByRole("button", { name: /^Bad/ }).click();
  await expect(worth.locator('[aria-live="polite"]')).toContainText("$6.59");
  await expect(worth).toContainText("less than the price");
  await expect(worth.getByRole("button", { name: /^Bad/ })).toHaveAttribute("aria-pressed", "true");

  const price = page.getByRole("list", { name: "Against the price" });
  await expect(price.getByRole("listitem").filter({ hasText: "Margin of safety" })).toContainText("30.7%");
  // Buy-below price: shown with the policy's required return, or a pointer to set one (the e2e user may have no policy yet).
  await expect(price.getByText(/^Buy-below price/)).toBeVisible();
  const lossGain = price.getByRole("listitem").filter({ hasText: "Loss against gain" });
  await expect(lossGain).toContainText("45.1%");
  await expect(lossGain).toContainText("65.7%");
  await expect(price.getByRole("listitem").filter({ hasText: "Risk tier" })).toContainText("Growth");
  // Yearly return if the price reaches the probability-weighted value (weights 25/50/25, bear held flat).
  await expect(page.getByRole("list", { name: "Yearly return" }).getByRole("listitem").filter({ hasText: "by year 1" })).toContainText("38.6%");
  // Reverse DCF: a price below the base value needs less growth than entered.
  const needs = page.getByRole("list", { name: "What the price needs" }).getByRole("listitem");
  await expect(needs.filter({ hasText: "Revenue growth" })).toContainText(/Your most likely case says 10\.0%.*points less/);
  await expect(needs.filter({ hasText: "EBIT margin" })).toContainText("Your most likely case says 20.0%");
  // Worked out again at the latest price; no stored statements for this made-up company.
  await expect(page.getByRole("note", { name: "What today's price assumes" })).toContainText(/the price assumes .* revenue growth a year for \d+ years, against 10\.0% in your most likely case; no stored history to compare with\./);
  const tags = ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"];
  expect((await (await axeBuilder(page)).withTags(tags).analyze()).violations.map((v) => v.id)).toEqual([]);

  const parts = page.getByRole("navigation", { name: "Valuation", exact: true });
  await parts.getByRole("link", { name: "Workings" }).click();
  await expect(page.getByRole("table", { name: /Value per share by discount rate/ })).toContainText("17.31");
  await expect(page.getByLabel("From the forecast to a share", { exact: true }).getByText("$17.31")).toBeVisible();
  expect((await (await axeBuilder(page)).withTags(tags).analyze()).violations.map((v) => v.id)).toEqual([]);
  await parts.getByRole("link", { name: "New version" }).click();

  // A second version needs a reason and keeps the first.
  await page.locator('[name="base.margin"]').fill("18");
  await page.getByLabel("What changed since the previous version").fill("Lower base margin");
  await page.getByRole("button", { name: "Value and save version" }).click();
  await expect(page.getByText(/Version 2, valued/)).toBeVisible();
  await expect(page.getByRole("region", { name: "Versions" }).getByRole("listitem")).toHaveCount(2);

  await page.goto("/valuation");
  await expect(page.getByRole("region", { name: "Your valuations" }).locator("li").filter({ hasText: code })).toContainText("version 2");
});

test("choose a company's peers with reasons", async ({ page }) => {
  const stamp = String(Date.now()).slice(-4);
  const [subject, peerA, peerB] = [`S${stamp}`, `PA${stamp}`, `PB${stamp}`];

  await page.goto("/watchlists");
  const listName = `Peers E2E ${Date.now()}`;
  await openNewList(page);
  await page.getByLabel("Watchlist name").fill(listName);
  await page.getByRole("button", { name: "Create watchlist" }).click();
  const list = page.getByRole("article", { name: listName });
  await expect(list).toBeVisible();
  await list.getByText("Add one Orion doesn't know").click();
  for (const code of [subject, peerA, peerB]) {
    await list.getByLabel("Code", { exact: true }).fill(code);
    await list.getByLabel("Company name").fill(`Example ${code} Ltd`);
    await list.getByRole("button", { name: "Add to watchlist" }).click();
    await expect(list.getByText(`Added ${code}.`)).toBeVisible();
  }

  await page.goto("/valuation");
  await page.getByLabel("Code").fill(subject);
  await page.getByRole("button", { name: "Open valuation" }).click();
  await page.getByRole("navigation", { name: "Valuation", exact: true }).getByRole("link", { name: "Peers" }).click();
  const peers = page.getByRole("region", { name: "Peers" });
  await expect(peers.getByText(/^No peers chosen yet/)).toBeVisible();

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
  await page.getByRole("navigation", { name: "Valuation", exact: true }).getByRole("link", { name: "Peers" }).click();
  const comparables = page.getByRole("region", { name: "Comparable companies" });
  await expect(comparables.getByText("Choose peers above")).toBeVisible();

  const peers = page.getByRole("region", { name: "Peers" });
  await peers.locator('[name="peers"]').fill(`${codes.p1} Same market\n${codes.p2} Same market\n${codes.p3} Same market`);
  await peers.getByRole("button", { name: "Save peers" }).click();
  await expect(page.getByRole("region", { name: "Peers" }).getByRole("listitem")).toHaveCount(3);

  // EV/revenue quartiles 1.5, 2, 2.5 x revenue 1000, less net debt 200, over 100 shares.
  const section = page.getByRole("region", { name: "Comparable companies" });
  await expect(section).toContainText("If it were priced like its peers$18.00");
  await expect(section).toContainText("From 13.00 to 23.00");
  const row = section.getByRole("row", { name: /EV \/ revenue/ });
  await expect(row).toContainText("18.00");
  await expect(row).toContainText("10.0% above peers");
  await expect((await axeBuilder(page)).include("#comparables").analyze().then((r) => r.violations)).resolves.toEqual([]);

  await section.getByRole("button", { name: "Save comparables version" }).click();
  await expect(page.getByText(/Last saved \(version 1/)).toContainText("$18.00 a share, from 13.00 to 23.00, using 1 measure and 3 peers");
});

test("a comparison Claude made shows its value, its companies and why each was chosen", async ({ page }) => {
  const code = securityCode("PC");
  const sql = postgres(process.env.DATABASE_URL!, { max: 1 });
  try {
    const [security] = await sql`insert into securities (exchange_id, ticker, name, type, currency) select id, ${code}, 'E2E Compared By Claude', 'stock', 'USD' from exchanges where code = 'NYSE' returning id`;
    const company = (id: string, label: string, revenue: string, price: string) => ({
      companyId: id, label, fiscalPeriod: "to 2026-09-30", periodEnd: "2026-09-30", months: 12, currency: "USD", unit: "1", sharesOutstanding: "10", debt: "0", cash: "0", otherClaims: "0",
      revenue, ebitda: null, ebit: null, netIncome: null, bookEquity: null, freeCashFlow: null, source: "SEC, twelve months", price, priceCurrency: "USD", priceDate: "2026-12-31",
    });
    const inputs = {
      format: 1,
      madeBy: "claude",
      target: company(security!.id as string, `NYSE:${code}`, "100", "8"),
      peers: [["A", "10"], ["B", "20"], ["C", "30"]].map(([l, p]) => ({ ...company(`p${l}`, `NYSE:PEER${l}`, "100", p!), reason: `Made-up reason ${l}.` })),
      unavailable: [{ label: "NYSE:PEERD", reason: "A made-up bank." }],
    };
    await sql`insert into comparables_versions (user_id, security_id, version_number, as_of, currency, low_value_per_share, mid_value_per_share, high_value_per_share, multiples_used, inputs, outputs, notes)
              values (${process.env.ORION_E2E_USER_ID!}, ${security!.id}, 1, '2027-01-02', 'USD', 15, 20, 25, 1, ${sql.json(inputs)}, '{}', 'Made-up note on growth.')`;
    await page.goto(`/valuation?security=${security!.id}&show=peers`);
  } finally {
    await sql.end();
  }
  const section = page.getByRole("region", { name: "Comparable companies" });
  await expect(section).toContainText("Claude compared it with 3 companies on 2 Jan 2027");
  await expect(section).toContainText("US$20.00");
  await expect(section).toContainText("Made-up note on growth.");
  await expect(section).toContainText("NYSE:PEERD not used: A made-up bank.");
  await section.getByText("Why these companies").click();
  await expect(section.getByText("Made-up reason B.")).toBeVisible();
  await expect(page.getByRole("region", { name: "Your own peers" })).toBeVisible();
  await expect((await axeBuilder(page)).include("#comparables").analyze().then((r) => r.violations)).resolves.toEqual([]);
});

test("open a valuation proposed through the connector, then save it as a version", async ({ page }) => {
  const code = securityCode("VD");
  // The hand-worked example (base 17.31 per share), saved as a draft the way the connector does.
  const year = (label: string, growth: string, margin: string) => ({
    label,
    revenueGrowth: growth,
    ebitMargin: margin,
    taxRate: "0.30",
    depreciationToRevenue: "0.05",
    capexToRevenue: "0.05",
    netWorkingCapitalToRevenue: "0.10",
  });
  const scenario = (growth: string, margin: string, g: string) => ({
    discountRate: "0.10",
    terminal: { method: "perpetuity_growth", growthRate: g },
    years: [year("FY2027", growth, margin), year("FY2028", growth, margin)],
    rationale: "",
  });
  const inputs = {
    format: 1,
    currency: "AUD",
    unit: "1000000",
    timing: "end_of_year",
    baseRevenue: "100",
    baseNetWorkingCapital: "10",
    debt: "30",
    cash: "10",
    otherClaims: "0",
    nonOperatingAssets: "0",
    sharesOutstanding: "10000000",
    scenarios: { bear: scenario("0", "0.10", "0.02"), base: scenario("0.10", "0.20", "0.02"), bull: scenario("0.10", "0.20", "0.03") },
    requiredMarginOfSafety: "0.25",
  };
  const sql = postgres(process.env.DATABASE_URL!, { max: 1 });
  try {
    const [security] = await sql<{ id: string }[]>`
      insert into securities (exchange_id, ticker, name, type, currency)
      select id, ${code}, 'Example Draft Ltd (made-up)', 'stock', 'AUD' from exchanges where code = 'ASX' returning id`;
    await sql`insert into valuation_drafts (user_id, security_id, inputs, notes, source)
              values (${process.env.ORION_E2E_USER_ID!}, ${security!.id}, ${sql.json(inputs)}, 'Growth from the made-up annual report.', 'Claude via the Orion connector')`;
  } finally {
    await sql.end();
  }

  await page.goto("/valuation");
  const waiting = page.getByRole("region", { name: /proposed valuation/ });
  const proposed = waiting.locator("a", { hasText: code });
  await expect(proposed).toContainText("$17.31");
  // With many drafts waiting, those without a price are in the folded part.
  if (!(await proposed.isVisible())) await waiting.getByText(/^Show \d+ more$/).click();
  await proposed.click();
  await expect(page.getByRole("region", { name: "A proposed valuation" })).toContainText("$17.31");
  await expect(page.locator('[name="baseRevenue"]')).toHaveValue("100");
  await expect(page.getByRole("textbox", { name: /^Notes: reasons/ })).toHaveValue("Growth from the made-up annual report.");
  await page.getByRole("button", { name: "Value and save version" }).click();

  await expect(page.getByText(/Version 1, valued/)).toBeVisible();
  await expect(page.getByText("$17.31").first()).toBeVisible();
  await page.goto("/valuation");
  await expect(page.getByRole("heading", { name: "What companies are worth" })).toBeVisible();
  await expect(proposed).toHaveCount(0);
});

test("value an explorer's projects with the risked NAV method (#198)", async ({ page }) => {
  const code = securityCode("XN");
  await page.goto("/watchlists");
  const listName = `Explorer E2E ${Date.now()}`;
  await openNewList(page);
  await page.getByLabel("Watchlist name").fill(listName);
  await page.getByRole("button", { name: "Create watchlist" }).click();
  const list = page.getByRole("article", { name: listName });
  await list.getByText("Add one Orion doesn't know").click();
  await list.getByLabel("Code", { exact: true }).fill(code);
  await list.getByLabel("Company name").fill("Example Explorer Ltd");
  await list.getByRole("button", { name: "Add to watchlist" }).click();
  await expect(list.getByText(`Added ${code}.`)).toBeVisible();

  await page.goto("/valuation");
  await page.getByLabel("Code").fill(code);
  await page.getByRole("button", { name: "Open valuation" }).click();
  await page.getByRole("navigation", { name: "Valuation method" }).getByRole("link", { name: /^Explorer/ }).click();
  const form = page.getByRole("form", { name: "Explorer valuation" });
  await expect(form).toBeVisible();

  // Made-up figures, worked by hand in src/core/valuation/explorer-inputs.test.ts: base 0.40 a share.
  const fill = async (name: string, value: string) => form.locator(`[name="${name}"]`).fill(value);
  await fill("project.1.name", "Project A");
  await fill("project.1.value", "100");
  await fill("project.1.chance", "40");
  await fill("project.2.name", "Project B");
  await fill("project.2.value", "50");
  await fill("project.2.chance", "20");
  await fill("currency", "AUD");
  await fill("cash", "10");
  await fill("debt", "5");
  await fill("corporateCosts", "15");
  await fill("sharesOnIssue", "100000000");
  await fill("fundingNeeded", "20");
  await fill("issuePrice", "0.40");
  await fill("requiredReturn", "15");
  await fill("weight.bear", "25");
  await fill("weight.base", "50");
  await fill("weight.bull", "25");
  await fill("price", "0.30");
  await fill("priceDate", "2026-12-18");

  // A missing balance-sheet source is refused and the typed figures stay.
  await form.getByRole("button", { name: "Value projects and save version" }).click();
  await expect(form.getByRole("status")).toContainText("Say where cash, debt and shares come from.");
  await expect(form.locator('[name="project.1.value"]')).toHaveValue("100");
  await fill("balanceSource", "Made-up quarterly report");
  await form.getByRole("button", { name: "Value projects and save version" }).click();

  await expect(page.getByText(/Version 1, valued/)).toBeVisible();
  await expect(page.getByRole("note", { name: "Forecast track record" })).toBeVisible();
  const worth = page.getByRole("region", { name: "What a share is worth" });
  await expect(worth.getByRole("button", { name: /^Likely/ })).toContainText("$0.400");
  await expect(worth.getByRole("button", { name: /^Bad/ })).toContainText("$0.067");
  await expect(worth.getByRole("button", { name: /^Good/ })).toContainText("$1.07");
  await expect(page.getByRole("list", { name: "Yearly return" }).getByRole("listitem").filter({ hasText: "by year 1" })).toContainText("84.4%");
  const axe = await (await axeBuilder(page)).analyze();
  expect(axe.violations).toEqual([]);
  await page.getByRole("navigation", { name: "Valuation", exact: true }).getByRole("link", { name: "Workings" }).click();
  await expect(page.getByRole("table", { name: "Projects, value if developed and chance of development" }).getByRole("row", { name: /^Project A/ })).toContainText("40.0");
  await expect(page.getByText(/existing holders keep 66\.7% of the company/)).toBeVisible();

  // The next version starts from this one on the explorer form.
  await page.goto(`/valuation?code=${code}&exchange=ASX&show=new`);
  const next = page.getByRole("form", { name: "Explorer valuation" });
  await expect(next.locator('[name="project.2.name"]')).toHaveValue("Project B");

  // Version 2: Project B becomes a drug-style milestone project (figures from the milestones golden test).
  const set = async (name: string, value: string) => next.locator(`[name="${name}"]`).fill(value);
  await set("project.2.value", "");
  await set("project.2.chance", "");
  await next.locator("details").nth(1).locator("summary").click();
  await set("project.2.launchValue", "500");
  await set("project.2.launchYears", "5");
  await set("project.2.discountRate", "10");
  const phases = [
    ["Phase 2", "10", "0", "40"],
    ["Phase 3", "50", "2", "60"],
    ["Approval", "5", "4", "90"],
  ];
  for (const [k, [name, cost, years, chance]] of phases.entries()) {
    await set(`project.2.phase.${k + 1}.name`, name!);
    await set(`project.2.phase.${k + 1}.cost`, cost!);
    await set(`project.2.phase.${k + 1}.years`, years!);
    await set(`project.2.phase.${k + 1}.chance`, chance!);
  }
  await set("changeSummary", "Project B valued by its milestones");
  await next.getByRole("button", { name: "Value projects and save version" }).click();
  await expect(page.getByText(/Version 2, valued/)).toBeVisible();
  await page.getByRole("navigation", { name: "Valuation", exact: true }).getByRole("link", { name: "Workings" }).click();
  const milestones = page.getByRole("table", { name: /Project B: milestones at 10\.0% a year/ });
  await expect(milestones.getByRole("row", { name: /^Phase 3/ })).toContainText("40.0%");
  await expect(page.getByText(/risk-adjusted value \(rNPV\) 39\.7/)).toBeVisible();
  expect((await (await axeBuilder(page)).analyze()).violations).toEqual([]);
});
