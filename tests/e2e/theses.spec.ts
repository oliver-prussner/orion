import { axeBuilder } from "./axe";
import { expect, test } from "@playwright/test";
import postgres from "postgres";
import { securityCode } from "./codes";

// Needs the e2e database (scripts/e2e/setup-database.sh). Made-up company and thesis only.
test.skip(!process.env.DATABASE_URL, "No database for end-to-end tests in this environment");

test("structured thesis: pillars, kill criteria, a manual check and thesis health", async ({ page }) => {
  const code = securityCode("T");
  const sql = postgres(process.env.DATABASE_URL!, { max: 1 });
  let securityId: string;
  try {
    const [security] = await sql<{ id: string }[]>`
      insert into securities (exchange_id, ticker, name, type, currency)
      select id, ${code}, 'Thesis Test Ltd', 'stock', 'AUD' from exchanges where code = 'ASX' returning id`;
    securityId = security!.id;
  } finally {
    await sql.end();
  }

  await page.goto(`/research/security/${securityId}?show=notes`);
  const form = page.getByRole("form", { name: "New thesis version" });
  await page.getByText("Write your reasons").click();
  await form.getByLabel("Thesis", { exact: true }).fill("Contract wins drive margin growth.");
  await form.getByLabel("What would change my mind").fill("Losing the main contract.");
  await form.getByLabel("When I would sell").fill("Sell if the main contract is lost.");
  await form.getByText("Pillars, indicators and kill criteria").click();
  await form.getByLabel("Pillar 1 title").fill("Main contract renewed");
  await form.getByLabel("Pillar 1 kill criteria").fill("Contract not renewed");
  await form.getByLabel("Pillar 1 indicator 1", { exact: true }).fill("Renewal confirmed");
  await form.getByLabel("Pillar 1 indicator 1 watches").selectOption("manual");
  await form.getByLabel("Pillar 2 title").fill("Margins expand");
  await form.getByLabel("Pillar 2 kill criteria").fill("Operating margin below 15%");
  await form.getByLabel("Pillar 2 indicator 1", { exact: true }).fill("Operating margin");
  await form.getByLabel("Pillar 2 indicator 1 watches").selectOption("operating_margin");
  await form.getByLabel("Pillar 2 indicator 1 threshold").fill("15");
  await form.getByRole("button", { name: "Save as new thesis version" }).click();
  await expect(form.getByRole("status")).toHaveText("Thesis saved.");

  // No statements are stored for this company, so the margin is unknown and the thesis needs watching.
  await expect(page.getByText("Thesis health: Watch")).toBeVisible();
  await expect(page.getByText("Operating margin: not checked yet")).toBeVisible();
  await expect(page.getByText("When I would sell: Sell if the main contract is lost.")).toBeVisible();

  // A failed manual check breaks the pillar and the thesis.
  const check = page.getByRole("form", { name: "Check: Renewal confirmed" });
  await check.getByLabel("Holds?").selectOption("fail");
  await check.getByLabel("Note").fill("Tender lost to a competitor");
  await check.getByRole("button", { name: "Record check" }).click();
  await expect(page.getByText("Thesis health: Broken")).toBeVisible();
  await expect(page.getByText(/Renewal confirmed: fails/)).toBeVisible();

  // The next version starts from the current pillars.
  await expect(form.getByLabel("Pillar 2 indicator 1 threshold")).toHaveValue("15");

  const axe = await (await axeBuilder(page)).withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"]).analyze();
  expect(axe.violations).toEqual([]);

  // Today asks about the failed reason. Rows past the fifth are folded.
  await page.goto("/");
  await expect(page.getByRole("region", { name: "To do" })).toContainText(`A reason for owning ${code} has failed`, { timeout: 20_000 });
});

test("theses proposed through the connector are saved with one button from Research", async ({ page }) => {
  const code = securityCode("U");
  const sql = postgres(process.env.DATABASE_URL!, { max: 1 });
  let securityId: string;
  try {
    const [security] = await sql<{ id: string }[]>`
      insert into securities (exchange_id, ticker, name, type, currency)
      select id, ${code}, 'Drafted Thesis Ltd (made-up)', 'stock', 'AUD' from exchanges where code = 'ASX' returning id`;
    securityId = security!.id;
    await sql`
      insert into thesis_drafts (user_id, security_id, statement, would_change_my_mind, sell_conditions, pillars, proposer)
      values (${process.env.ORION_E2E_USER_ID!}, ${securityId}, 'The made-up mine opens on time.', 'The permit is refused.', 'Sell if refused.',
        ${sql.json([{ title: "Permit granted", killCriteria: "Not granted by June 2027.", indicators: [{ key: crypto.randomUUID(), kind: "manual", label: "Permit on track" }] }])},
        'Claude via the Orion connector')`;
  } finally {
    await sql.end();
  }

  // The company page shows the proposal in full, not as ollie's thesis.
  await page.goto(`/research/security/${securityId}?show=notes`);
  const proposed = page.getByRole("group", { name: "Proposed thesis" });
  await expect(proposed).toContainText("It is not your thesis until you save it.");
  await expect(page.getByText(/^Not written yet\./)).toBeVisible();

  await page.setViewportSize({ width: 390, height: 664 });
  await page.goto("/research/waiting");
  const waiting = page.getByRole("region", { name: "Your reasons for owning" });
  await expect(waiting.getByRole("article", { name: new RegExp(code) })).toContainText("Give it up if: Not granted by June 2027.");
  const axe = await (await axeBuilder(page)).include('#thesis-drafts').analyze();
  expect(axe.violations).toEqual([]);
  await waiting.getByRole("button", { name: /^Save (all \d+ as my theses|as my thesis)$/ }).click();
  // The card says it is done where it was pressed, then closes to one line.
  await expect(waiting.getByRole("paragraph").filter({ hasText: /Orion now tests news against them\.$/ }).last()).toBeInViewport();
  await page.goto("/research");
  await expect(page.getByRole("heading", { name: "Your reasons for owning" })).toBeVisible();
  await page.goto("/research/waiting");
  await expect(page.getByRole("heading", { name: "Waiting for you" })).toBeVisible();
  await expect(waiting.getByRole("article", { name: new RegExp(code) })).toHaveCount(0);

  await page.goto(`/research/security/${securityId}?show=notes`);
  await expect(page.getByText("Thesis health: Watch")).toBeVisible();
  await expect(page.getByRole("group", { name: "Proposed thesis" })).toHaveCount(0);
});
