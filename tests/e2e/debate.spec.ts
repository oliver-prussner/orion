import { axeBuilder } from "./axe";
import { expect, test } from "@playwright/test";
import postgres from "postgres";
import { exampleBearCaseFile } from "@/core/research/fixtures/example-bear-case";
import { exampleDebateFile } from "@/core/research/fixtures/example-debate";
import { securityCode } from "./codes";

// Needs the e2e database (scripts/e2e/setup-database.sh). Made-up company only.
test.skip(!process.env.DATABASE_URL, "No database for end-to-end tests in this environment");

test("run bull, bear and judge rounds on a published bear case", async ({ page }) => {
  const code = securityCode("J");
  const name = "Debate Test Ltd (made-up)";
  const sql = postgres(process.env.DATABASE_URL!, { max: 1 });
  let securityId: string;
  try {
    const [row] = await sql<{ id: string }[]>`
      insert into securities (exchange_id, ticker, name, type, currency)
      select id, ${code}, ${name}, 'stock', 'AUD' from exchanges where code = 'ASX' returning id`;
    securityId = row!.id;
    // A plain thesis to add the debate's kill criteria to.
    await sql`
      insert into theses (user_id, security_id, version_number, statement, would_change_my_mind)
      values (${process.env.ORION_E2E_USER_ID!}, ${securityId}, 1, 'Made-up thesis.', 'Made-up test.')`;
  } finally {
    await sql.end();
  }
  const today = new Date().toISOString().slice(0, 10);

  // A published bear case to argue about.
  await page.goto(`/research/security/${securityId}?show=research`);
  const bear = exampleBearCaseFile();
  bear.security = { exchange: "ASX", code, name };
  bear.asOf = today;
  bear.sources[0]!.retrievedOn = today;
  bear.summary = `Made-up bear case ${Date.now()}.`;
  const bearSection = page.getByRole("region", { name: "The case against" });
  await bearSection.getByText("Get a case against").click();
  await bearSection.getByLabel("Or paste the bear case").fill(JSON.stringify(bear));
  await bearSection.getByRole("button", { name: "Import bear case as draft" }).click();
  await expect(page.getByRole("heading", { level: 1, name: "Bear case 1" })).toBeVisible();
  const rounds = page.getByRole("region", { name: "Bull, bear and judge rounds" });
  await expect(rounds).toContainText("Publish the bear case to run the rounds on it.");
  await page.getByRole("button", { name: "Publish bear case" }).click();

  await rounds.getByText("Run a debate").click();
  await rounds.getByRole("button", { name: "Make debate instructions" }).click();
  const instructions = rounds.getByRole("textbox", { name: "Debate instructions" });
  await expect(instructions).toHaveValue(new RegExp(`ASX: ${code}`));
  await expect(instructions).toHaveValue(/### Argument 1: Funding gap means heavy dilution/);

  const debate = exampleDebateFile();
  debate.security = { exchange: "ASX", code, name };
  debate.asOf = today;
  debate.sources[0]!.retrievedOn = today;
  debate.judgeSummary = `Made-up debate ${Date.now()}.`;
  await rounds.getByLabel("Or paste the debate").fill(JSON.stringify(debate));
  await rounds.getByRole("button", { name: "Check debate" }).click();
  await expect(rounds.getByRole("status")).toContainText("The file is valid: 2 rounds on bear case 1");
  await rounds.getByRole("button", { name: "Import debate as draft" }).click();

  await expect(page.getByRole("heading", { level: 1, name: "Debate 1" })).toBeVisible();
  await expect(page.getByText("1 unanswered, 1 partly answered, 0 answered")).toBeVisible();
  await expect(page.getByRole("heading", { name: /Price assumptions look generous/ })).toBeVisible();
  await expect(page.getByText("No binding debt facility signed by 30 June 2027.")).toBeVisible();
  // On a phone the two sides slide; a tap and a swipe land in the same place.
  await page.setViewportSize({ width: 390, height: 844 });
  const sides = page.getByRole("group", { name: "Both sides of point 1" });
  await sides.getByRole("button", { name: "Bear reply" }).click();
  await expect(sides.getByRole("button", { name: "Bear reply" })).toHaveAttribute("aria-pressed", "true");
  await expect(page.getByText("A non-binding term sheet is not funding")).toBeInViewport();
  await page.setViewportSize({ width: 1280, height: 900 });

  const axe = await (await axeBuilder(page)).withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"]).analyze();
  expect(axe.violations.map((v) => v.id)).toEqual([]);
  await page.getByRole("button", { name: "Publish debate" }).click();
  await expect(page.getByRole("article").getByText(/Published \d+ \w+ \d{4}, as of/)).toBeVisible();


  // An open point becomes a kill criterion in a new thesis version.
  const point = page.getByRole("region", { name: /Price assumptions look generous/ });
  await point.getByRole("button", { name: "Add to thesis as a kill criterion" }).click();
  await expect(point).toContainText("In the current thesis as a kill criterion.");
  await expect(page.getByRole("region", { name: /Funding gap means heavy dilution/ }).getByRole("button", { name: "Add to thesis as a kill criterion" })).toBeVisible();

  await page.goto(`/research/security/${securityId}?show=research`);
  await expect(page.getByRole("region", { name: "The case against" })).toContainText("debate: 1 unanswered, 1 partly answered");
  await page.goto(`/research/security/${securityId}?show=notes`);
  await expect(page.getByText("Contract prices below the study's deck for two consecutive quarters.").first()).toBeVisible();
});
