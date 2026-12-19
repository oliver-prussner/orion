import { expect, test } from "@playwright/test";
import postgres from "postgres";
import { securityCode } from "./codes";

// Needs the e2e database (scripts/e2e/setup-database.sh). Made-up data only.
test.skip(!process.env.DATABASE_URL, "No database for end-to-end tests in this environment");

// A phone-width check: no page may scroll sideways (wide tables scroll inside their own box).
const PAGES = [
  "/",
  "/portfolio",
  "/portfolio/opportunities",
  "/portfolio/stress-test",
  "/portfolio/fit",
  "/portfolio/policy",
  "/research",
  "/research/discover",
  "/research/scorecard",
  "/watchlists",
  "/automations",
  "/digest",
  "/briefing",
  "/settings",
  "/settings/audit-log",
  "/valuation",
  "/comparisons",
];

test.describe("phone width", () => {
  test.use({ viewport: { width: 390, height: 844 } });

  for (const path of PAGES) {
    test(`${path} does not scroll sideways`, async ({ page }) => {
      await page.goto(path);
      await expect(page.locator("h1")).toBeVisible();
      const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
      expect(overflow).toBeLessThanOrEqual(1);
    });
  }
});

test("a company page has jump links to its sections and to its valuation", async ({ page }) => {
  const code = securityCode("PL");
  const sql = postgres(process.env.DATABASE_URL!, { max: 1 });
  let id: string;
  try {
    const [row] = await sql<{ id: string }[]>`
      insert into securities (exchange_id, ticker, name, type, currency)
      select id, ${code}, 'JUMP LINKS LTD', 'stock', 'AUD' from exchanges where code = 'ASX' returning id`;
    id = row!.id;
  } finally {
    await sql.end();
  }
  await page.goto(`/research/security/${id}`);
  const nav = page.getByRole("navigation", { name: "On this page" });
  await nav.getByRole("link", { name: "Bear case" }).click();
  await expect(page).toHaveURL(/#bear-case$/);
  await expect(page.getByRole("heading", { name: "Independent bear case" })).toBeInViewport();
  await expect(page.getByText("No research yet.").getByRole("link", { name: "Research page" })).toHaveAttribute("href", "/research");
  await nav.getByRole("link", { name: "Valuation" }).click();
  await expect(page).toHaveURL(new RegExp(`/valuation\\?security=${id}$`));
  await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
});
