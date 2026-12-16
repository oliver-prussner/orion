import { expect, test } from "@playwright/test";
import postgres from "postgres";

// Needs the e2e database (scripts/e2e/setup-database.sh). Made-up security and prices only.
test.skip(!process.env.DATABASE_URL, "No database for end-to-end tests in this environment");

test("add a price automation, run it now, read and dismiss the alert, see the run history", async ({ page }) => {
  const code = `Q${String(Date.now()).slice(-5)}`;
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

  await page.goto("/automations");
  // No VAPID keys in CI: the page says alerts only appear on screen.
  await expect(page.getByText("Push notifications are not set up on the server yet")).toBeVisible();
  const form = page.getByRole("form", { name: "New automation" });
  await form.getByLabel("Name").fill(`${code} above 10`);
  await form.getByLabel("ASX code").fill(code);
  await form.getByLabel("Price (AUD)").fill("10");
  await form.getByRole("button", { name: "Add automation" }).click();
  await expect(form.getByRole("status")).toContainText("Automation added");

  const row = page.getByRole("table", { name: "Automations" }).getByRole("row", { name: new RegExp(`${code} above 10`) });
  await expect(row).toContainText("Close at or above AUD 10");
  await expect(row).toContainText("Not run yet");
  await row.getByRole("button", { name: `Run ${code} above 10 now` }).click();
  await expect(row).toContainText("Checked 1 security, 1 met the rule, 1 new alert.");

  const alert = page.getByRole("list", { name: "Alerts" }).getByRole("listitem").filter({ hasText: `${code} closed above AUD 10` });
  await expect(alert).toContainText("Closed at AUD 10.5 on 2026-01-06, above your level of AUD 10 (5.00% above).");
  await alert.getByRole("button", { name: "Mark read" }).click();
  await expect(alert.getByRole("button", { name: "Mark read" })).toHaveCount(0);

  // Running again while the rule stays true raises nothing new.
  await row.getByRole("button", { name: `Run ${code} above 10 now` }).click();
  await expect(row).toContainText("1 met the rule, 0 new alerts.");

  await alert.getByRole("button", { name: "Dismiss" }).click();
  await expect(alert).toHaveCount(0);

  await row.getByRole("link", { name: "History" }).click();
  const history = page.getByRole("table", { name: "Run history" });
  await expect(history.getByRole("row")).toHaveCount(3);
  await expect(history).toContainText("US$0.00");

  await row.getByRole("button", { name: "Turn off" }).click();
  await expect(row).toContainText("(off)");
  await row.getByRole("button", { name: `Delete ${code} above 10` }).click();
  await expect(row).toHaveCount(0);
});

test("set up a daily portfolio summary for an account", async ({ page }) => {
  const name = `Summary ${Date.now()}`;
  await page.goto("/portfolio");
  await page.getByLabel("Account name").fill(name);
  await page.getByRole("button", { name: "Add account" }).click();
  await expect(page.getByRole("article", { name: new RegExp(name) })).toBeVisible();

  await page.goto("/automations");
  const form = page.getByRole("form", { name: "New automation" });
  await form.getByLabel("Name").fill(name);
  await form.getByLabel("Watch for").selectOption("portfolio_summary");
  await form.locator("select[name=accountId]").selectOption({ label: name });
  await form.getByRole("button", { name: "Add automation" }).click();
  await expect(form.getByRole("status")).toContainText("Automation added");

  const row = page.getByRole("table", { name: "Automations" }).getByRole("row", { name: new RegExp(name) });
  await expect(row).toContainText(`Account: ${name}`);
  await row.getByRole("button", { name: `Run ${name} now` }).click();
  await expect(row).toContainText(`${name}: no holdings on`);
  await row.getByRole("button", { name: `Delete ${name}` }).click();
  await expect(row).toHaveCount(0);
});
