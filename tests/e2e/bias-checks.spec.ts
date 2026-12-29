import { axeBuilder } from "./axe";
import { expect, test } from "@playwright/test";
import postgres from "postgres";

// Needs the e2e database (scripts/e2e/setup-database.sh). Made-up company and prices only.
test.skip(!process.env.DATABASE_URL, "No database for end-to-end tests in this environment");

test("a thesis rewritten after a price fall is flagged on the research page", async ({ page }) => {
  const code = `BZ${String(Math.floor(Math.random() * 1e4)).padStart(4, "0")}`;
  const userId = process.env.ORION_E2E_USER_ID!;
  const sql = postgres(process.env.DATABASE_URL!, { max: 1 });
  let securityId: string;
  try {
    const [sec] = await sql<{ id: string }[]>`
      insert into securities (exchange_id, ticker, name, type, currency)
      select id, ${code}, 'Bias Test Ltd (made-up)', 'stock', 'AUD' from exchanges where code = 'ASX' returning id`;
    securityId = sec!.id;
    for (const [date, close] of [["2025-01-02", "10"], ["2025-04-01", "7.5"]] as const) {
      await sql`insert into prices_daily (security_id, date, close, currency, provider, licence, retrieved_at)
        values (${securityId}, ${date}, ${close}, 'AUD', 'e2e', 'personal', now())`;
    }
    for (const [n, at] of [[1, "2025-01-02T03:00:00Z"], [2, "2025-04-01T03:00:00Z"]] as const) {
      await sql`insert into theses (user_id, security_id, version_number, statement, would_change_my_mind, created_at)
        values (${userId}, ${securityId}, ${n}, ${`Made-up thesis ${n}.`}, 'Margins fall two years running.', ${at})`;
    }
  } finally {
    await sql.end();
  }

  await page.goto(`/research/security/${securityId}?show=notes#bias-checks`);
  const section = page.getByRole("region", { name: "Bias checks" });
  await expect(section).toContainText("Reasons rewritten after a price fall");
  await expect(section).toContainText("Version 2 of your reasons was written after the price fell 25.0% (10 to 7.5) since v1");
  const axe = await (await axeBuilder(page)).include("#bias-checks").analyze();
  expect(axe.violations).toEqual([]);
});
