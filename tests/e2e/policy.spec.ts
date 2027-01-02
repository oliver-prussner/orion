import { axeBuilder } from "./axe";
import { expect, test } from "@playwright/test";
import postgres from "postgres";
import { securityCode } from "./codes";
import { addAccount, openByHand } from "./trades-form";

// Needs the e2e database (scripts/e2e/setup-database.sh). Made-up policy text only.
test.skip(!process.env.DATABASE_URL, "No database for end-to-end tests in this environment");

test("accept Orion's suggested rules with one tap", async ({ page }) => {
  await page.goto("/portfolio/policy");
  await expect(page.getByRole("form", { name: "Your rules" })).toBeVisible();
  const accept = page.getByRole("button", { name: "Use these" });
  // Saved rules are permanent, so on a database that already has some there is nothing to accept.
  test.skip((await accept.count()) === 0, "This database already has saved rules");
  await accept.click();
  await expect(page.getByText("Orion's suggested rules are now yours").last()).toBeVisible();
  await page.reload();
  await expect(page.getByText("Accepted Orion's suggested rules")).toBeVisible();
  await expect(accept).toHaveCount(0);
});

test("write an investment policy, see it checked, keep versions", async ({ page }) => {
  const goals = `Grow long-term wealth ${Date.now()}`;
  await page.goto("/portfolio/policy");
  const form = page.getByRole("form", { name: "Your rules" });
  await form.getByLabel("What the money is for").fill(goals);
  await form.getByLabel("Most in one company").fill("100");
  await form.getByLabel("Most in one sector").fill("");
  await form.getByLabel("Most in speculative ideas").fill("");
  await form.getByLabel("Return a new idea must beat").fill("12");
  await form.getByLabel("What changed and why").fill("First written down");
  await form.getByRole("button", { name: "Save your rules" }).click();
  await expect(form.getByRole("status")).toHaveText(/^Saved as version \d+\.$/);

  // A limit of 100% always holds, whatever the e2e account holds.
  await expect(page.getByText("A new idea must be expected to return at least 12.0% a year.")).toBeVisible();
  await expect(page.getByRole("heading", { name: "History" })).toBeVisible();
  await expect(page.getByText("First written down").first()).toBeVisible();

  // Saving the same policy again is refused.
  await form.getByLabel("What changed and why").fill("No real change");
  await form.getByRole("button", { name: "Save your rules" }).click();
  await expect(form.getByRole("status")).toHaveText("The policy has not changed.");

  // Bad limits get a plain message.
  await form.getByLabel("Most in one company").fill("150");
  await form.getByLabel("What changed and why").fill("Too high");
  await form.getByRole("button", { name: "Save your rules" }).click();
  await expect(form.getByRole("status")).toHaveText(/Most in one company must be a number above 0 and at most 100/);

  const axe = await (await axeBuilder(page)).withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"]).analyze();
  expect(axe.violations).toEqual([]);
});

// Last here, because saving rules in another file at the same time would upset the tests above.
test("pick an income band where the tax rate is missed (D-204)", async ({ page }) => {
  const code = securityCode("TX");
  const account = await addAccount(page, `Tax ${Date.now()}`);
  await openByHand(account);
  await account.getByLabel("Type").selectOption("buy");
  await account.getByLabel("Date", { exact: true }).fill("2024-01-10");
  await account.getByLabel("ASX code").fill(code);
  await account.getByLabel("Units").fill("100");
  await account.getByLabel("Price per unit").fill("10");
  await account.getByLabel("Company name").fill("TAX RATE TEST LTD");
  await account.getByRole("button", { name: "Add transaction" }).click();
  await expect(account.getByRole("table", { name: "Holdings" })).toContainText(code);
  const sql = postgres(process.env.DATABASE_URL!, { max: 1 });
  await sql`insert into prices_daily (security_id, date, close, currency, provider, licence, retrieved_at) select id, current_date - 1, 12, 'AUD', 'test', 'personal', now() from securities where ticker = ${code}`;
  await sql.end();

  // A database that already has a rate saved starts without one.
  await page.goto("/portfolio/policy");
  const rules = page.getByRole("form", { name: "Your rules" });
  if ((await rules.getByLabel("Your marginal tax rate").inputValue()) !== "") {
    await rules.getByLabel("Your marginal tax rate").fill("");
    await rules.getByLabel("What changed and why").fill("No rate");
    await rules.getByRole("button", { name: "Save your rules" }).click();
    await expect(rules.getByRole("status")).toHaveText(/^Saved as version/);
  }
  await page.goto(`/portfolio/sell?holding=ASX:${code}`);
  const rate = page.getByRole("form", { name: "Your tax rate" });
  await rate.getByRole("combobox").selectOption("30");
  const axe = await (await axeBuilder(page)).withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"]).analyze();
  expect(axe.violations).toEqual([]);
  await rate.getByRole("button", { name: "Save" }).click();
  await expect(page.getByRole("list", { name: "Tax on this sale" })).toContainText("of tax at your 30% rate");
  await expect(rate).toHaveCount(0);
  await page.goto("/portfolio/policy");
  await expect(page.getByLabel("Your marginal tax rate")).toHaveValue("30");
});
