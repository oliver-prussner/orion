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
  const form = page.getByRole("form", { name: "My reasons for owning it" });
  await page.getByText("Write your reasons").click();
  await form.getByLabel("Why own it").fill("Contract wins drive margin growth.");
  await form.getByLabel("What would change my mind").fill("Losing the main contract.");
  await form.getByLabel("When I would sell").fill("Sell if the main contract is lost.");
  // Each reason is folded, and asks only for what its choices need.
  const reason = (n: number) => form.getByRole("group", { name: `Reason ${n}`, exact: true });
  const watch = (n: number) => reason(n).getByRole("group", { name: "Thing to watch 1" });
  await form.locator("summary", { hasText: "Reason 1" }).click();
  await expect(watch(1).getByLabel("Call it")).toBeHidden();
  await reason(1).getByLabel("The reason").fill("Main contract renewed");
  await reason(1).getByLabel("I would give it up if").fill("Contract not renewed");
  await watch(1).getByLabel("Orion should watch").selectOption("manual");
  await expect(watch(1).getByLabel("This figure")).toBeHidden();
  await watch(1).getByLabel("Call it").fill("Renewal confirmed");
  await form.locator("summary", { hasText: "Reason 2" }).click();
  await reason(2).getByLabel("The reason").fill("Margins expand");
  await reason(2).getByLabel("I would give it up if").fill("Operating margin below 15%");
  await watch(2).getByLabel("Orion should watch").selectOption("operating_margin");
  await watch(2).getByLabel("Call it").fill("Operating margin");
  await watch(2).getByLabel("This figure").fill("15");
  await form.getByRole("button", { name: "Save my reasons" }).click();
  await expect(form.getByRole("status")).toHaveText("Your reasons are saved.");

  // No statements are stored for this company, so the margin is unknown and the thesis needs watching.
  await expect(page.getByText("Do they still hold? Watch")).toBeVisible();
  await expect(page.getByText("Operating margin: not checked yet")).toBeVisible();
  await expect(page.getByText("When I would sell: Sell if the main contract is lost.")).toBeVisible();

  // A failed manual check breaks the pillar and the thesis.
  const check = page.getByRole("form", { name: "Check: Renewal confirmed" });
  await check.getByLabel("Still true?").selectOption("fail");
  await check.getByLabel("Note").fill("Tender lost to a competitor");
  await check.getByRole("button", { name: "Record check" }).click();
  await expect(page.getByText("Do they still hold? Failed")).toBeVisible();
  await expect(page.getByText(/Renewal confirmed: fails/)).toBeVisible();

  // The next version starts from the current one.
  await expect(form.getByLabel("Why own it")).toHaveValue("Contract wins drive margin growth.");
  await expect(form.getByText("Reason 2: Margins expand")).toBeVisible();
  await expect(watch(2).getByLabel("This figure")).toHaveValue("15");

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
  const proposed = page.getByRole("group", { name: "Proposed reasons" });
  await expect(proposed).toContainText("They are not yours until you save them.");
  await expect(page.getByText(/^Not written yet\./)).toBeVisible();

  await page.setViewportSize({ width: 390, height: 664 });
  await page.goto("/research/waiting");
  const waiting = page.getByRole("region", { name: "Your reasons for owning" });
  await expect(waiting.getByRole("article", { name: new RegExp(code) })).toContainText("Give it up if: Not granted by June 2027.");
  const axe = await (await axeBuilder(page)).include('#thesis-drafts').analyze();
  expect(axe.violations).toEqual([]);
  await waiting.getByRole("button", { name: /^Save (all \d+ as my reasons|as my reasons)$/ }).click();
  // The card says it is done where it was pressed, then closes to one line.
  await expect(waiting.getByRole("paragraph").filter({ hasText: /Orion now tests news against them\.$/ }).last()).toBeInViewport();
  await page.goto("/research");
  await expect(page.getByRole("heading", { name: "Your reasons for owning" })).toBeVisible();
  await page.goto("/research/waiting");
  await expect(page.getByRole("heading", { name: "Waiting for you" })).toBeVisible();
  await expect(waiting.getByRole("article", { name: new RegExp(code) })).toHaveCount(0);

  await page.goto(`/research/security/${securityId}?show=notes`);
  await expect(page.getByText("Do they still hold? Watch")).toBeVisible();
  await expect(page.getByRole("group", { name: "Proposed reasons" })).toHaveCount(0);
});
