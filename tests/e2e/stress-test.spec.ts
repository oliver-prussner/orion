import { axeBuilder } from "./axe";
import { expect, test } from "@playwright/test";
import postgres from "postgres";
import { securityCode } from "./codes";
import { addAccount, openByHand } from "./trades-form";

// Needs the e2e database (scripts/e2e/setup-database.sh). Made-up security and price only.
test.skip(!process.env.DATABASE_URL, "No database for end-to-end tests in this environment");

test("stress test a holding with preset and custom scenarios", async ({ page }) => {
  const name = `Stress ${Date.now()}`;
  const code = securityCode("X");

  // 100 units bought at 10.00.
  const holdingsAccount = await addAccount(page, name);
  await openByHand(holdingsAccount);
  await holdingsAccount.getByLabel("Type").selectOption("buy");
  await holdingsAccount.getByLabel("Date", { exact: true }).fill("2025-01-02");
  await holdingsAccount.getByLabel("ASX code").fill(code);
  await holdingsAccount.getByLabel("Units").fill("100");
  await holdingsAccount.getByLabel("Price per unit").fill("10");
  await holdingsAccount.getByLabel("Company name").fill("STRESS TEST LTD");
  await holdingsAccount.getByRole("button", { name: "Add transaction" }).click();
  await expect(holdingsAccount.getByRole("table", { name: "Holdings" })).toContainText(code);

  // Yesterday's close of 20.00: worth 2,000.00 today.
  const yesterday = new Date(Date.now() - 86_400_000).toISOString().slice(0, 10);
  const sql = postgres(process.env.DATABASE_URL!, { max: 1 });
  try {
    await sql`
      insert into prices_daily (security_id, date, close, currency, provider, licence, retrieved_at)
      select s.id, ${yesterday}, 20, 'AUD', 'test', 'personal', now()
      from securities s join exchanges e on e.id = s.exchange_id where e.code = 'ASX' and s.ticker = ${code}`;
  } finally {
    await sql.end();
  }

  await page.goto("/portfolio");
  await page.getByRole("main").getByRole("link", { name: "Stress test" }).click();
  await expect(page.getByRole("heading", { level: 1, name: "Stress test" })).toBeVisible();
  const account = page.getByRole("article", { name: new RegExp(name) });
  const total = account.getByRole("status");
  const scenarios = account.getByRole("group", { name: `What if, for ${name}` });
  await expect(total).toContainText("$2,000");
  await expect(scenarios.getByRole("button", { name: /Today/ })).toHaveAttribute("aria-pressed", "true");

  // Every result is on its button, and a tap changes the total and the bars without a new page.
  await expect(scenarios.getByRole("button", { name: /Severe fall of 40%/ })).toContainText("\u221240.0%");
  await scenarios.getByRole("button", { name: /Shares fall 20%/ }).click();
  await expect(total).toContainText("$1,600");
  await expect(total).toContainText("You would lose $400 (\u221220.0%)");
  // An Australian dollar holding does not move with the Australian dollar.
  await scenarios.getByRole("button", { name: /Australian dollar rises 15%/ }).click();
  await expect(total).toContainText("No change to what you own");

  // The digits roll to the new figure, unless the phone asks for less motion.
  const roll = () => total.locator(".digit > span").first().evaluate((e) => Number.parseFloat(getComputedStyle(e).transitionDuration));
  await page.emulateMedia({ reducedMotion: "no-preference" });
  expect(await roll()).toBeGreaterThan(0.05);
  await page.emulateMedia({ reducedMotion: "reduce" });
  expect(await roll()).toBeLessThan(0.05);

  await scenarios.getByRole("button", { name: /Australian shares fall 25%/ }).click();
  const detail = account.getByRole("list", { name: "Each holding: Australian shares fall 25%" }).getByRole("listitem").filter({ hasText: code });
  await expect(detail).toContainText("\u221225.0%, Australia");
  await expect(detail).toContainText("$1,500");
  await expect(account).toContainText(`Most of the fall comes from ${code} (100%).`);
  // The address keeps the choice, so it can be reopened.
  await page.reload();
  await expect(total).toContainText("$1,500");

  // Gold falls 25%: nothing is linked to gold, so the effect is not known (not "0%").
  await expect(scenarios.getByRole("button", { name: /Gold falls 25%/ })).toContainText("Not known");
  await scenarios.getByRole("button", { name: /Gold falls 25%/ }).click();
  await expect(total).toContainText("Not known: nothing you own is linked to it");
  await account.getByText("What your holdings are linked to").click();
  await expect(account.getByRole("list", { name: "Linked commodity or rate" })).toContainText("Not linked");
  await expect(page.getByRole("heading", { level: 2, name: "Holdings that move together" })).toBeVisible();

  // Your own moves: Australian shares down 10%.
  await account.locator("summary", { hasText: "Try your own moves" }).click();
  const form = account.getByRole("form", { name: "Try your own moves" });
  await form.getByLabel("Australian shares").fill("-10");
  await form.getByRole("button", { name: "Run it" }).click();
  await expect(account.getByRole("list", { name: "Each holding: Your scenario" }).getByRole("listitem").filter({ hasText: code })).toContainText("$1,800");

  // Invalid input is refused with a message.
  await form.getByLabel("Australian shares").fill("-150");
  await form.getByRole("button", { name: "Run it" }).click();
  await expect(account.getByRole("alert")).toContainText("between -100 and 500");

  // WCAG A/AA (issue #107).
  const results = await (await axeBuilder(page)).withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"]).analyze();
  expect(results.violations.map((v) => v.id)).toEqual([]);
});
