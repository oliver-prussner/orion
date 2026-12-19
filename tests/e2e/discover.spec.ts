import AxeBuilder from "@axe-core/playwright";
import { expect, test } from "@playwright/test";

// Needs the e2e database (scripts/e2e/setup-database.sh). Reads whatever made-up securities other specs created.
test.skip(!process.env.DATABASE_URL, "No database for end-to-end tests in this environment");

test("coverage tiers and a transparent screen", async ({ page }) => {
  await page.goto("/research");
  await page.getByRole("link", { name: "Discover" }).click();
  await expect(page.getByRole("heading", { level: 1, name: "Discover" })).toBeVisible();
  await expect(page.getByRole("region", { name: "Coverage" })).toContainText("Universe");

  await page.getByLabel("Field 1").selectOption({ label: "Gross margin (latest year)" });
  await page.getByLabel("Threshold 1").fill("0.5");
  await page.getByRole("button", { name: "Run screen" }).click();
  await expect(page.getByRole("heading", { name: /^Results: \d+ of \d+ pass every criterion$/ })).toBeVisible();
  await expect(page.getByRole("columnheader", { name: "Gross margin (latest year) ≥ 50.0%" })).toBeVisible();
  await expect(page.getByText("Gross margin (latest year):", { exact: false }).first()).toBeVisible();

  // A threshold that is not a number is refused with the reason.
  await page.goto("/research/discover?field=roic&op=at_least&min=lots");
  await expect(page.getByRole("region", { name: "Screen" }).getByRole("alert")).toContainText('"lots" is not a number.');

  const results = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"]).analyze();
  expect(results.violations.map((v) => v.id)).toEqual([]);
});

test("an idea moves through the pipeline with a reason at each step", async ({ page }) => {
  const code = `IP${String(Date.now()).slice(-4)}`;
  await page.goto(`/research/search?q=${code}`);
  const add = page.getByRole("form", { name: "Add a listing Orion has not seen" });
  await add.getByLabel("Company name").fill("IDEA TEST LTD");
  await add.getByRole("button", { name: "Add and open" }).click();
  await expect(page.getByRole("heading", { level: 1 })).toContainText("IDEA TEST LTD");

  const pipeline = page.getByRole("region", { name: "Idea pipeline" });
  await expect(pipeline).toContainText("Not in the idea pipeline");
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

  await page.goto("/research/discover");
  const board = page.getByRole("region", { name: "Idea pipeline" });
  await expect(board.getByRole("link", { name: `ASX:${code}` })).toBeVisible();
  await expect(board).toContainText("Made-up: worth a look if margins hold.");
});
