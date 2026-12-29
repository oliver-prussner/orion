import { axeBuilder } from "./axe";
import { expect, type Page, test } from "@playwright/test";
import { buildPdf } from "@/core/sources/testing/build-pdf";
import { syntheticNote } from "@/modules/portfolio/import/fixtures/synthetic-trade-confirmation";
import { MODULES } from "@/app/_shell/modules";

// WCAG 2.2 level A and AA rules (issue #107). Every module page and the sign-in
// page must load with no violations; a new module is covered automatically.
const WCAG_TAGS = ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"];

const PAGES = [...MODULES.map((m) => ({ name: m.label, path: m.href })), { name: "More", path: "/more" }, { name: "Sign in", path: "/login" },
  ...["watching", "news", "dates"].map((show) => ({ name: `Alerts, ${show}`, path: `/automations?show=${show}` })),
  ...["connections", "data"].map((show) => ({ name: `Settings, ${show}`, path: `/settings?show=${show}` })),
  { name: "Activity log", path: "/settings/audit-log" },
  { name: "Offline", path: "/offline.html" },
];

async function violations(page: Page) {
  const results = await (await axeBuilder(page)).withTags(WCAG_TAGS).analyze();
  return results.violations.map((v) => ({
    rule: v.id,
    impact: v.impact,
    help: v.help,
    targets: v.nodes.map((n) => n.target.join(" ")),
  }));
}

for (const colorScheme of ["light", "dark"] as const) {
  test.describe(`${colorScheme} theme`, () => {
    test.use({ colorScheme });
    for (const { name, path } of PAGES) {
      test(`${name} page has no WCAG A/AA violations`, async ({ page }) => {
        await page.goto(path);
        await page.waitForLoadState("networkidle");
        expect(await violations(page)).toEqual([]);
      });
    }
  });
}

test("portfolio with an account and an import preview has no violations", async ({ page }) => {
  test.skip(!process.env.DATABASE_URL, "No database for end-to-end tests in this environment");
  const name = `A11y ${Date.now()}`;
  await page.goto("/portfolio/trades");
  await page.getByLabel("Account name").fill(name);
  await page.getByRole("button", { name: "Add account" }).click();
  const account = page.getByRole("article", { name: new RegExp(name) });
  await account.getByLabel("Document").selectOption("contract_note");
  await account
    .getByLabel("File")
    .setInputFiles({ name: "note.pdf", mimeType: "application/pdf", buffer: Buffer.from(buildPdf(syntheticNote({ confirmation: `9${Date.now()}` }))) });
  await account.getByRole("button", { name: "Preview" }).click();
  await expect(account.getByRole("table", { name: "Trades found in the file" })).toBeVisible();
  expect(await violations(page)).toEqual([]);
});

test("keyboard users can skip straight to the main content", async ({ page }) => {
  await page.goto("/portfolio");
  await page.keyboard.press("Tab");
  const skip = page.getByRole("link", { name: "Skip to main content" });
  await expect(skip).toBeFocused();
  await expect(skip).toBeVisible();
  await page.keyboard.press("Enter");
  await expect(page.locator("main")).toBeFocused();
});
