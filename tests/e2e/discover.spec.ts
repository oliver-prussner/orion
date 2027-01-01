import { axeBuilder } from "./axe";
import { expect, test } from "@playwright/test";
import postgres from "postgres";
import { securityCode } from "./codes";

// Needs the e2e database (scripts/e2e/setup-database.sh). Reads whatever made-up securities other specs created.
test.skip(!process.env.DATABASE_URL, "No database for end-to-end tests in this environment");

test("coverage tiers and a transparent screen", async ({ page }) => {
  await page.goto("/research");
  await page.getByRole("main").getByRole("link", { name: "Discover" }).click();
  await expect(page.getByRole("heading", { level: 1, name: "Discover" })).toBeVisible();
  await expect(page.getByRole("region", { name: "Found by Orion" })).toContainText("not a quality score");
  const parts = page.getByRole("navigation", { name: "Discover" });
  await parts.getByRole("link", { name: "Signals" }).click();
  await expect(page.getByRole("region", { name: "Were the signals right?" })).toBeVisible();
  await parts.getByRole("link", { name: "Screen" }).click();
  await expect(page.getByRole("region", { name: "Coverage" })).toContainText("Universe");

  await page.getByLabel("Figure 1").selectOption({ label: "Gross margin (latest year)" });
  await page.getByLabel("This number 1").fill("50");
  await page.getByRole("button", { name: "Run screen" }).click();
  await expect(page.getByRole("heading", { name: /^Results: \d+ of \d+ pass every rule$/ })).toBeVisible();
  await expect(page.getByRole("columnheader", { name: "Gross margin (latest year) at least 50.0%" })).toBeVisible();
  await expect(page.getByRole("region", { name: "Screen", exact: true }).getByText("Gross margin (latest year):")).toBeVisible();

  // A threshold that is not a number is refused with the reason.
  await page.goto("/research/discover?field=roic&op=at_least&min=lots");
  await expect(page.getByRole("region", { name: "Screen", exact: true }).getByRole("alert")).toContainText('"lots" is not a number.');

  const results = await (await axeBuilder(page)).withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"]).analyze();
  expect(results.violations.map((v) => v.id)).toEqual([]);
});

test("an idea moves through the pipeline with a reason at each step", async ({ page }) => {
  const code = securityCode("IP");
  await page.goto(`/research/search?q=${code}`);
  const add = page.getByRole("form", { name: "Add a listing Orion has not seen" });
  await add.getByLabel("Company name").fill("IDEA TEST LTD");
  await add.getByRole("button", { name: "Add and open" }).click();
  await expect(page.getByRole("heading", { level: 1 })).toContainText("Idea Test Ltd");

  await page.getByRole("navigation", { name: "Parts of this company" }).getByRole("link", { name: "My notes" }).click();
  const pipeline = page.getByRole("region", { name: "Idea progress" });
  await pipeline.getByRole("heading", { name: "Idea progress" }).click();
  await expect(pipeline).toContainText("Not one of your ideas yet");
  const form = pipeline.getByRole("form", { name: "Record the next idea step" });
  await form.getByLabel("Reason").fill("Made-up: new contract.");
  await form.getByRole("button", { name: "Record step" }).click();
  await expect(form.getByRole("status")).toContainText("Say where you spotted it.");
  await form.getByLabel("Where you spotted it").fill("Made-up newsletter");
  await form.getByRole("button", { name: "Record step" }).click();
  await expect(pipeline.getByRole("listitem")).toContainText("Spotted");

  await expect(form.getByLabel("Next stage")).toHaveValue("triaged");
  await form.getByLabel("Reason").fill("Made-up: worth a look if margins hold.");
  await form.getByRole("button", { name: "Record step" }).click();
  await expect(pipeline.getByRole("listitem")).toHaveCount(2);

  // The opportunity card: an answer needs its evidence category; blanks stay unknown.
  const card = page.getByRole("region", { name: "Opportunity card" });
  await card.getByText("Write the card").click();
  const cardForm = card.getByRole("form", { name: "Write the opportunity card" });
  await cardForm.getByRole("textbox", { name: "What has happened or is developing" }).fill("Made-up: a new contract worth a fifth of revenue.");
  await cardForm.getByRole("button", { name: "Save card" }).click();
  await expect(cardForm.getByRole("status")).toContainText("What has happened or is developing: choose the evidence category");
  await cardForm.getByRole("combobox", { name: "Evidence category: What has happened or is developing" }).selectOption({ label: "2. Company-reported historical information" });
  await cardForm.getByRole("button", { name: "Save card" }).click();
  await expect(cardForm.getByRole("status")).toContainText("Saved card version 1.");
  await expect(card).toContainText("1 of 10 questions answered");
  await expect(card).toContainText("Made-up: a new contract worth a fifth of revenue.");

  await page.goto("/research/discover?show=ideas");
  const board = page.getByRole("region", { name: "Your ideas" });
  await expect(board.getByRole("link", { name: new RegExp(`ASX:${code}`) })).toBeVisible();
  await expect(board).toContainText("Made-up: worth a look if margins hold.");
});

test("a company Orion found is sent to be researched next, or turned down, with one press", async ({ page }) => {
  const suffix = String(Date.now()).slice(-5);
  const user = process.env.ORION_E2E_USER_ID ?? "00000000-0000-4000-8000-0000000000e2";
  const names = [`Found First ${suffix} Inc`, `Found Second ${suffix} Inc`] as const;
  const sql = postgres(process.env.DATABASE_URL!, { max: 1 });
  try {
    for (const [i, name] of names.entries()) {
      const [row] = await sql<{ id: string }[]>`
        insert into securities (exchange_id, ticker, name, type, currency)
        select id, ${`F${i}${suffix}`}, ${name}, 'stock', 'USD' from exchanges where code = 'NYSE' returning id`;
      await sql`insert into idea_signals (user_id, security_id, kind, direction, reference, summary, first_available_on)
        values (${user}, ${row!.id}, 'discovery_prescreen', 'opportunity', 'prescreen:CY2025', 'Made up: ranked near the top.', '2025-12-31')`;
      await sql`insert into idea_steps (user_id, security_id, stage, reason, source, occurred_on) values (${user}, ${row!.id}, 'spotted', 'Made up', 'Orion signal: test', current_date - 1)`;
    }
  } finally {
    await sql.end();
  }
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/research/discover");
  const found = page.getByRole("list", { name: "Found by Orion" }).getByRole("listitem");
  const [first, second] = [found.filter({ hasText: names[0] }), found.filter({ hasText: names[1] })];
  await first.getByRole("button", { name: "Research next" }).click();
  await expect(first).toContainText("You asked for this one next.");
  await expect(first.getByRole("button", { name: "Research next" })).toHaveCount(0);
  await second.getByRole("button", { name: "Not for me" }).click();
  await expect(second).toHaveCount(0);
  await expect(page.getByRole("region", { name: "Found by Orion" })).toContainText("turned down");
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  const results = await (await axeBuilder(page)).withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"]).analyze();
  expect(results.violations.map((v) => v.id)).toEqual([]);
});

test("Discover lists the companies Claude looked at, and says so on one Orion found (D-155)", async ({ page }) => {
  const suffix = String(Date.now()).slice(-5);
  const user = process.env.ORION_E2E_USER_ID ?? "00000000-0000-4000-8000-0000000000e2";
  const name = `Looked At ${suffix} Inc`;
  const sql = postgres(process.env.DATABASE_URL!, { max: 1 });
  try {
    const [row] = await sql<{ id: string }[]>`
      insert into securities (exchange_id, ticker, name, type, currency)
      select id, ${`F7${suffix}`}, ${name}, 'stock', 'USD' from exchanges where code = 'NYSE' returning id`;
    await sql`insert into idea_signals (user_id, security_id, kind, direction, reference, summary, first_available_on)
      values (${user}, ${row!.id}, 'discovery_prescreen', 'opportunity', 'prescreen:CY2025', 'Made up: ranked near the top.', '2025-12-31')`;
    await sql`insert into idea_steps (user_id, security_id, stage, reason, source, occurred_on) values (${user}, ${row!.id}, 'spotted', 'Made up', 'Orion signal: test', current_date - 1)`;
    await sql`insert into first_looks (user_id, exchange_code, ticker, company_name, looked_on, currency, price, price_date, bear, base, bull, verdict, reason, look_again_below)
      values (${user}, 'NYSE', ${`F7${suffix}`}, ${name}, current_date - 1, 'USD', 10, current_date - 2, 4, 9, 15, 'set_aside', 'Made up: sales are flat.', 6.5)`;
  } finally {
    await sql.end();
  }
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/research/discover");
  await expect(page.getByRole("list", { name: "Found by Orion" }).getByRole("listitem").filter({ hasText: name })).toContainText("and set it aside");
  await page.getByRole("navigation", { name: "Discover" }).getByRole("link", { name: "Looked at" }).click();
  // The tab bar scrolls sideways here, but its links are the keyboard stops, not the bar.
  await expect(page.getByRole("group", { name: /scrolls sideways/ })).toHaveCount(0);
  await page.getByRole("searchbox", { name: "Find a company" }).fill(name);
  await page.getByRole("button", { name: "Find" }).click();
  const row = page.getByRole("list", { name: "Set aside" }).getByRole("listitem");
  await expect(row).toHaveCount(1);
  // 9 / 10 - 1 = -10%; a search with one answer shows it opened.
  await expect(row).toContainText("\u221210%");
  await expect(row).toContainText(/If it goes badly\s*US\$4\.00\s*Most likely\s*US\$9\.00\s*If it goes well\s*US\$15\.00/);
  await expect(row).toContainText("Its price was US$10.00 on");
  await expect(row.getByText("Made up: sales are flat.")).toBeVisible();
  await expect(row).toContainText("Look again at US$6.50 or less.");
  // SEC's late close comes in at the price worth another look (D-156).
  const later = postgres(process.env.DATABASE_URL!, { max: 1 });
  await later`insert into universe_companies (provider, cik, name, ticker, exchange, retrieved_at, close, close_on) values ('sec-edgar', ${`97${suffix}`}, ${name}, ${`F7${suffix}`}, 'NYSE', now(), 6.4, current_date - 1)`;
  await later.end();
  await page.reload();
  await expect(page.getByRole("list", { name: "Down to the price to look again" }).getByRole("listitem")).toContainText("It has since come down to US$6.40");
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  const results = await (await axeBuilder(page)).withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"]).analyze();
  expect(results.violations.map((v) => v.id)).toEqual([]);
});

test("a theme lists its member companies and which links lack a source (#203)", async ({ page }) => {
  const suffix = String(Date.now()).slice(-4);
  const theme = `Made-up theme ${suffix}`;
  const sql = postgres(process.env.DATABASE_URL!, { max: 1 });
  const ids: string[] = [];
  try {
    for (const code of [`TA${suffix}`, `TB${suffix}`]) {
      const [row] = await sql<{ id: string }[]>`
        insert into securities (exchange_id, ticker, name, type, currency)
        select id, ${code}, ${`THEME TEST ${code} LTD`}, 'stock', 'AUD' from exchanges where code = 'ASX' returning id`;
      ids.push(row!.id);
    }
  } finally {
    await sql.end();
  }
  const form = page.getByRole("form", { name: "Add a link" });
  for (const [i, sourced] of [[0, true], [1, false]] as const) {
    await page.goto(`/research/security/${ids[i]}?show=research#relationships`);
    await page.getByText("Add a link").click();
    await form.locator("select[name=relation]").selectOption({ label: "is exposed to" });
    await form.locator("select[name=otherKind]").selectOption({ label: "Theme" });
    await form.getByLabel("Code or name").fill(theme);
    if (sourced) {
      await form.locator("select[name=category]").selectOption({ label: "Company reported" });
      await form.getByLabel("Source address").fill("https://example.com/made-up-presentation");
      await form.getByLabel("Source title").fill("Made-up presentation");
    } else {
      await form.locator("select[name=category]").selectOption({ label: "Speculation (no source needed)" });
    }
    await form.getByRole("button", { name: "Add link" }).click();
    await expect(form.getByRole("status")).toHaveText("Link added.");
  }

  await page.goto("/research/discover?show=themes");
  const item = page.getByRole("region", { name: "Themes" }).getByRole("listitem").filter({ hasText: theme });
  await expect(item).toContainText("2 companies, 1 without a source yet");
  await expect(item.getByRole("link", { name: `ASX:TA${suffix}` })).toBeVisible();
  await expect(item.getByRole("link", { name: `ASX:TB${suffix}` })).toContainText("(no source)");
  await item.getByRole("link", { name: theme }).click();
  await expect(page.getByRole("heading", { level: 1 })).toContainText(theme);
});

test("Discover shows how far companies got in the pipeline and what it cost (D-182)", async ({ page }) => {
  const user = process.env.ORION_E2E_USER_ID ?? "00000000-0000-4000-8000-0000000000e2";
  const code = securityCode("RL");
  const name = `Pipeline ${code} Ltd`;
  const sql = postgres(process.env.DATABASE_URL!, { max: 1 });
  try {
    const scores = { upside: 4, early: 5, likelihood: 4, catalyst: 4, quality: 3, downside: 3, evidence: 3 };
    for (const stage of ["screen", "assessment", "deep"]) {
      await sql`insert into research_leads (user_id, exchange_code, ticker, company_name, stage, outcome, recorded_on, source, what_happened, scores, priority, reason, risk)
        values (${user}, 'ASX', ${code}, ${name}, ${stage}::research_stage, 'advance', current_date, 'contract', 'Made up: won a large contract.', ${sql.json(scores)}, 79, 'Made up: cheap next to its cash flow.', 'Made up: the contract is cancelled.')`;
    }
    await sql`insert into research_runs (user_id, kind, started_at, finished_at, summary, stage_tokens, lesson, tokens, cost_usd)
      values (${user}, 'daily', now() - interval '1 hour', now(), 'Made up', ${sql.json({ screen: 100 })}, 'Made up: read the cash line first.', 1000, 4)`;
  } finally {
    await sql.end();
  }
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/research/discover");
  await page.getByRole("navigation", { name: "Discover" }).getByRole("link", { name: "Pipeline" }).click();
  const shortlist = page.getByRole("region", { name: "Shortlist" });
  await shortlist.getByText(new RegExp(name)).click();
  await expect(shortlist.getByText("Made up: the contract is cancelled.").first()).toBeVisible();
  await expect(page.getByRole("table", { name: "Companies by stage" })).toContainText("Quick check");
  await expect(page.getByRole("table", { name: "Companies by source" })).toContainText("Contract, grant or government funding");
  await expect(page.getByRole("region", { name: "What Claude learned" })).toContainText("Made up: read the cash line first.");
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  const results = await (await axeBuilder(page)).withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"]).analyze();
  expect(results.violations.map((v) => v.id)).toEqual([]);
});
