import { expect, test, type Locator, type Page } from "@playwright/test";
import postgres from "postgres";
import { securityCode } from "./codes";

/** A rule under Watching, with its buttons unfolded. */
async function openRule(page: Page, name: string): Promise<Locator> {
  await page.goto("/automations?show=watching");
  const rule = page.getByRole("list", { name: "What Orion watches for" }).getByRole("listitem").filter({ has: page.getByRole("heading", { name, exact: true }) });
  await rule.getByText("Check now, history, delete").click();
  return rule;
}

/** The form for a new rule, unfolded. */
async function openNewRule(page: Page): Promise<Locator> {
  await page.goto("/automations?show=watching");
  await page.getByText("Watch for something new", { exact: true }).click();
  return page.getByRole("form", { name: "Watch for something new" });
}

// Needs the e2e database (scripts/e2e/setup-database.sh). Made-up security and prices only.
test.skip(!process.env.DATABASE_URL, "No database for end-to-end tests in this environment");

test("add a price automation, run it now, read and dismiss the alert, see the run history", async ({ page }) => {
  const code = securityCode("Q");
  const sql = postgres(process.env.DATABASE_URL!, { max: 1 });
  try {
    const [security] = await sql<{ id: string }[]>`
      insert into securities (exchange_id, ticker, name, type, currency)
      select id, ${code}, 'Automation Test Ltd', 'stock', 'AUD' from exchanges where code = 'ASX' returning id`;
    await sql`
      insert into prices_daily (security_id, date, close, currency, provider, licence, retrieved_at)
      values (${security!.id}, '2026-01-05', 9.50, 'AUD', 'test', 'personal', now()),
             (${security!.id}, '2026-01-06', 10.50, 'AUD', 'test', 'personal', now())`;
  } finally {
    await sql.end();
  }

  const form = await openNewRule(page);
  // No VAPID keys in CI: the page says alerts only appear on screen.
  await expect(page.getByText("Push notifications are not set up on the server yet")).toBeVisible();

  await form.getByLabel("Name").fill(`${code} above 10`);
  await form.getByLabel("ASX code").fill(code);
  await form.getByLabel("Price (AUD)").fill("10");
  await form.getByRole("button", { name: "Start watching" }).click();
  await expect(form.getByRole("status")).toContainText("Now watching");

  let row = await openRule(page, `${code} above 10`);
  await expect(row).toContainText("Close at or above AUD 10");
  await expect(row).toContainText("Not run yet");
  await row.getByRole("button", { name: `Check now: ${code} above 10` }).click();
  await expect(row).toContainText("Checked 1 security, 1 met the rule, 1 new alert.");

  await page.goto("/automations");
  const alert = page.getByRole("list", { name: "New alerts" }).getByRole("listitem").filter({ hasText: `${code} closed above AUD 10` });
  await expect(alert).toContainText(/Closed at AUD 10\.5 on 6 Jan( 2026)?, above your level of AUD 10 \(5\.00% above\)\./);
  await expect(alert).toContainText("Review today");
  await alert.getByRole("button", { name: "Done", exact: true }).click();
  await expect(alert.getByRole("button", { name: "Undo" })).toBeVisible();
  await page.reload();
  await expect(alert).toHaveCount(0);

  // Rating an alert feeds the proof-of-value check (D-033).
  const done = page.getByRole("list", { name: "Done alerts", exact: true }).getByRole("listitem").filter({ hasText: `${code} closed above AUD 10` });
  await done.getByText("Why Orion says this, and was it useful?").click();
  await done.getByRole("button", { name: "Useful", exact: true }).click();
  await expect(done.getByRole("button", { name: "Useful", exact: true })).toHaveAttribute("aria-pressed", "true");
  await expect(done.getByRole("button", { name: "Not useful" })).toHaveAttribute("aria-pressed", "false");

  // Running again while the rule stays true raises nothing new.
  row = await openRule(page, `${code} above 10`);
  await row.getByRole("button", { name: `Check now: ${code} above 10` }).click();
  await expect(row).toContainText("1 met the rule, 0 new alerts.");

  await page.goto("/automations");
  await done.getByText("Why Orion says this, and was it useful?").click();
  await done.getByRole("button", { name: "Remove" }).click();
  await expect(done).toHaveCount(0);

  row = await openRule(page, `${code} above 10`);
  await row.getByRole("link", { name: "History" }).click();
  await expect(row.getByRole("list", { name: "History" }).getByText("You started it.")).toHaveCount(2);

  const on = row.getByRole("switch", { name: `${code} above 10, on` });
  await on.click();
  await expect(on).toHaveAttribute("aria-checked", "false");
  await row.getByRole("button", { name: `Delete ${code} above 10` }).click();
  await row.getByRole("button", { name: `Yes, delete ${code} above 10` }).click();
  await expect(row).toHaveCount(0);
});

test("set up a daily portfolio summary for an account", async ({ page }) => {
  const name = `Summary ${Date.now()}`;
  await page.goto("/portfolio/trades");
  await page.getByLabel("Account name").fill(name);
  await page.getByRole("button", { name: "Add account" }).click();
  await expect(page.getByRole("article", { name: new RegExp(name) })).toBeVisible();

  const form = await openNewRule(page);

  await form.getByLabel("Name").fill(name);
  await form.getByLabel("Watch for").selectOption("portfolio_summary");
  await form.locator("select[name=accountId]").selectOption({ label: name });
  await form.getByRole("button", { name: "Start watching" }).click();
  await expect(form.getByRole("status")).toContainText("Now watching");

  const row = await openRule(page, name);
  await expect(row).toContainText(`Account: ${name}`);
  await row.getByRole("button", { name: `Check now: ${name}` }).click();
  await expect(row).toContainText(`${name}: no holdings on`);
  await row.getByRole("button", { name: `Delete ${name}` }).click();
  await row.getByRole("button", { name: `Yes, delete ${name}` }).click();
  await expect(row).toHaveCount(0);
});

test("a margin-of-safety automation uses the security's published valuation", async ({ page }) => {
  const code = securityCode("M");
  const sql = postgres(process.env.DATABASE_URL!, { max: 1 });
  try {
    const [security] = await sql<{ id: string }[]>`
      insert into securities (exchange_id, ticker, name, type, currency)
      select id, ${code}, 'Margin Test Ltd', 'stock', 'AUD' from exchanges where code = 'ASX' returning id`;
    await sql`
      insert into prices_daily (security_id, date, close, currency, provider, licence, retrieved_at)
      values (${security!.id}, '2026-01-06', 12.00, 'AUD', 'test', 'personal', now())`;
  } finally {
    await sql.end();
  }

  const addRule = async (name: string) => {
    const form = await openNewRule(page);
    await form.getByLabel("Name").fill(name);
    await form.getByLabel("Watch for").selectOption("margin_of_safety");
    await form.getByLabel("ASX code").fill(code);
    await form.getByRole("button", { name: "Start watching" }).click();
    await expect(form.getByRole("status")).toContainText("Now watching");
    return openRule(page, name);
  };

  // Before any valuation the rule has nothing to compare with.
  let row = await addRule(`${code} margin`);
  await row.getByRole("button", { name: `Check now: ${code} margin` }).click();
  await expect(row).toContainText("0 new alerts, 1 without enough data.");

  // Publish the hand-worked example valuation (base case AUD 17.31 per share).
  await page.goto("/valuation");
  await page.getByLabel("Code").fill(code);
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

  // Close 12 against 17.31 is a 30.67% margin, above the default 25%.
  row = await openRule(page, `${code} margin`);
  await row.getByRole("button", { name: `Check now: ${code} margin` }).click();
  await expect(row).toContainText("1 met the rule, 1 new alert.");
  await page.goto("/automations");
  await expect(page.getByRole("list", { name: "New alerts" })).toContainText(
    /Closed at AUD 12 on 6 Jan( 2026)?, 30\.67% below your intrinsic value of AUD 17\.31/,
  );
  row = await openRule(page, `${code} margin`);
  await row.getByRole("button", { name: `Delete ${code} margin` }).click();
  await row.getByRole("button", { name: `Yes, delete ${code} margin` }).click();
  await expect(row).toHaveCount(0);
});

test("add a catalyst date and get a reminder for it", async ({ page }) => {
  const code = securityCode("C");
  const sql = postgres(process.env.DATABASE_URL!, { max: 1 });
  try {
    await sql`
      insert into securities (exchange_id, ticker, name, type, currency)
      select id, ${code}, 'Catalyst Test Ltd', 'stock', 'AUD' from exchanges where code = 'ASX'`;
  } finally {
    await sql.end();
  }
  // Three days after today in Sydney, the date automations run on.
  const today = new Intl.DateTimeFormat("en-CA", { timeZone: "Australia/Sydney" }).format(new Date());
  const eventDate = new Date(Date.parse(`${today}T00:00:00Z`) + 3 * 86_400_000).toISOString().slice(0, 10);

  await page.goto("/automations?show=dates");
  await page.getByText("Add a date", { exact: true }).click();
  const calendar = page.getByRole("form", { name: "New catalyst date" });
  await calendar.getByLabel("ASX code").fill(code);
  await calendar.locator("select[name=kind]").selectOption("agm");
  await calendar.getByLabel("Date", { exact: true }).fill(eventDate);
  await calendar.getByLabel("Title").fill("Annual general meeting");
  await calendar.getByLabel("Source").fill("Notice of meeting");
  await calendar.getByRole("button", { name: "Add date" }).click();
  await expect(calendar.getByRole("status")).toContainText("Date added");
  const entry = page.getByRole("list", { name: "Dates", exact: true }).getByRole("listitem").filter({ hasText: code });
  await expect(entry).toContainText("in 3 days");
  await expect(entry).toContainText("Notice of meeting");

  const name = `${code} dates`;
  const form = await openNewRule(page);
  await form.getByLabel("Name").fill(name);
  await form.getByLabel("Watch for").selectOption("catalyst_reminder");
  await expect(form.getByLabel("ASX code")).toHaveCount(0);
  await form.locator("select[name=target]").selectOption("security");
  await form.getByLabel("ASX code").fill(code);
  await form.getByRole("button", { name: "Start watching" }).click();
  await expect(form.getByRole("status")).toContainText("Now watching");

  const row = await openRule(page, name);
  await expect(row).toContainText("7 days");
  await row.getByRole("button", { name: `Check now: ${name}` }).click();
  await expect(row).toContainText("1 event in the next 7 days.");
  await page.goto("/automations");
  const alert = page.getByRole("list", { name: "New alerts" }).getByRole("listitem").filter({ hasText: `${code}: Annual general meeting in 3 days` });
  await expect(alert).toContainText("Source: Notice of meeting");

  await (await openRule(page, name)).getByRole("button", { name: `Delete ${name}` }).click();
  await row.getByRole("button", { name: `Yes, delete ${name}` }).click();
  await expect(row).toHaveCount(0);
  await page.goto("/automations?show=dates");
  await entry.getByRole("button", { name: `Delete ${code} Annual general meeting` }).click();
  await entry.getByRole("button", { name: `Yes, delete ${code} Annual general meeting` }).click();
  await expect(entry).toHaveCount(0);
});

test("record an ASX announcement as an event and get an alert for it", async ({ page }) => {
  const code = securityCode("N");
  const sql = postgres(process.env.DATABASE_URL!, { max: 1 });
  try {
    await sql`
      insert into securities (exchange_id, ticker, name, type, currency)
      select id, ${code}, 'Announcement Test Ltd', 'stock', 'AUD' from exchanges where code = 'ASX'`;
  } finally {
    await sql.end();
  }
  const today = new Intl.DateTimeFormat("en-CA", { timeZone: "Australia/Sydney" }).format(new Date());

  await page.goto("/automations?show=news");
  await page.getByText("Add an announcement yourself", { exact: true }).click();
  const record = page.getByRole("form", { name: "Record an announcement" });
  await record.getByLabel("ASX code").fill(code);
  await record.getByLabel("Released").fill(today);
  await record.locator("select[name=category]").selectOption("capital");
  await record.getByLabel("Price sensitive").check();
  await record.getByLabel("Headline").fill("Placement to raise funds");
  await record.getByLabel("Where you read it").fill("ASX announcements page");
  await record.getByRole("button", { name: "Record announcement" }).click();
  await expect(record.getByRole("status")).toContainText("Announcement recorded");
  const entry = page.getByRole("list", { name: "News", exact: true }).getByRole("listitem").filter({ hasText: code });
  await expect(entry).toContainText("Big");

  const name = `${code} news`;
  const form = await openNewRule(page);
  await form.getByLabel("Name").fill(name);
  await form.locator("select[name=kind]").selectOption("events");
  await form.locator("select[name=target]").selectOption("security");
  await form.getByLabel("ASX code").fill(code);
  await form.getByRole("button", { name: "Start watching" }).click();
  await expect(form.getByRole("status")).toContainText("Now watching");
  // Every choice goes back to where it started, so what shows is what the next save sends.
  await expect(form.locator("select[name=kind]")).toHaveValue("price_threshold");
  await expect(form.getByLabel("Price (AUD)")).toBeVisible();

  const row = await openRule(page, name);
  await row.getByRole("button", { name: `Check now: ${name}` }).click();
  await expect(row).toContainText("1 event in the last 3 days, 1 new alert.");
  await page.goto("/automations");
  const alert = page.getByRole("list", { name: "New alerts" }).getByRole("listitem").filter({ hasText: `${code}: Placement to raise funds` });
  await expect(alert).toContainText("material");

  await (await openRule(page, name)).getByRole("button", { name: `Delete ${name}` }).click();
  await row.getByRole("button", { name: `Yes, delete ${name}` }).click();
  await expect(row).toHaveCount(0);
  await page.goto("/automations?show=news");
  await entry.getByRole("button", { name: `Delete ${code} Placement to raise funds` }).click();
  await entry.getByRole("button", { name: `Yes, delete ${code} Placement to raise funds` }).click();
  await expect(entry).toHaveCount(0);
});
