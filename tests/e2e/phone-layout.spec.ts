import { expect, test } from "@playwright/test";
import postgres from "postgres";
import { axeBuilder } from "./axe";
import { securityCode } from "./codes";

// Needs the e2e database (scripts/e2e/setup-database.sh). Made-up data only.
test.skip(!process.env.DATABASE_URL, "No database for end-to-end tests in this environment");

// A phone-width check: no page may scroll sideways (wide tables scroll inside their own box).
const PAGES = [
  "/",
  "/portfolio",
  "/portfolio/trades",
  "/portfolio/performance",
  "/portfolio/income",
  "/portfolio/opportunities",
  "/portfolio/stress-test",
  "/portfolio/fit",
  "/portfolio/sell",
  "/portfolio/policy",
  "/research",
  "/research/discover",
  "/research/scorecard",
  "/watchlists",
  "/automations",
  "/automations?show=watching",
  "/automations?show=news",
  "/automations?show=dates",
  "/digest",
  "/briefing",
  "/settings",
  "/settings?show=connections",
  "/settings?show=data",
  "/settings/audit-log",
  "/valuation",
  "/comparisons",
  "/more",
];

test.describe("phone width", () => {
  test.use({ viewport: { width: 390, height: 844 } });

  for (const path of PAGES) {
    test(`${path} does not scroll sideways`, async ({ page }) => {
      await page.goto(path);
      await expect(page.locator("h1")).toBeVisible();
      await page.waitForLoadState("networkidle");
      // The narrowest iPhone too, with every fold open: forms inside folds are where fields poke out.
      for (const width of [390, 320]) {
        await page.setViewportSize({ width, height: 844 });
        const overflow = await page.evaluate(() => {
          document.querySelectorAll("main details").forEach((d) => ((d as HTMLDetailsElement).open = true));
          return document.documentElement.scrollWidth - document.documentElement.clientWidth;
        });
        expect(overflow, `at ${width} px`).toBeLessThanOrEqual(1);
      }
    });

    test(`${path} keeps the spaces between its words`, async ({ page }) => {
      await page.goto(path);
      await page.waitForLoadState("networkidle");
      // Spacing set on a big number is handed down as a fixed length and closed up the small words beside it ("0 of 47").
      const squashed = await page.evaluate(() => {
        const found: string[] = [];
        const texts = document.createTreeWalker(document.querySelector("main")!, NodeFilter.SHOW_TEXT);
        for (let t = texts.nextNode(); t; t = texts.nextNode()) {
          if (!/\S\s+\S/.test(t.textContent ?? "")) continue;
          const style = getComputedStyle(t.parentElement!);
          if (parseFloat(style.wordSpacing) / parseFloat(style.fontSize) < -0.31) found.push(t.textContent!.trim().slice(0, 40));
        }
        return found;
      });
      expect(squashed).toEqual([]);
    });

    test(`${path} can be scrolled by keyboard wherever it scrolls`, async ({ page }) => {
      await page.goto(path);
      await page.waitForLoadState("networkidle");
      // Boxes are marked shortly after the page settles, so ask again until they are.
      await expect
        .poll(async () => (await (await axeBuilder(page)).withRules(["scrollable-region-focusable"]).analyze()).violations.flatMap((v) => v.nodes.map((n) => n.target.join(" "))))
        .toEqual([]);
    });
  }

  test("arrow keys scroll a wide table, which is a keyboard stop only while it overflows", async ({ page }) => {
    await page.goto("/settings");
    await page.waitForLoadState("networkidle");
    // A made-up table, so this keeps working whichever screens still have a wide one.
    await page.evaluate(() => {
      const wide = document.createElement("table");
      wide.setAttribute("aria-label", "Wide table");
      wide.innerHTML = `<tbody><tr>${"<td>A&nbsp;wide&nbsp;cell</td>".repeat(12)}</tr></tbody>`;
      document.querySelector("main")!.append(wide);
    });
    const table = page.getByRole("table", { name: "Wide table" });
    await expect(table).toHaveAttribute("tabindex", "0");
    await table.focus();
    await page.keyboard.press("ArrowRight");
    await expect.poll(() => table.evaluate((t) => t.scrollLeft)).toBeGreaterThan(0);
    await page.setViewportSize({ width: 1400, height: 900 });
    await expect(table).not.toHaveAttribute("tabindex");
  });
});

test("a company page opens at the section in its address and links to its valuation", async ({ page }) => {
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
  const parts = page.getByRole("navigation", { name: "Parts of this company" });
  await expect(page.getByRole("region", { name: "Is the price right?" })).toContainText("there is no valuation");
  await parts.getByRole("link", { name: "Research" }).click();
  await expect(page.getByRole("heading", { name: "The case against it" })).toBeVisible();
  await expect(page.getByText("No research yet.").getByRole("link", { name: "Research page" })).toHaveAttribute("href", "/research");
  // A topic is folded to one line, and an address that names it unfolds it.
  await expect(page.getByText("No promises recorded yet")).toBeVisible();
  await expect(page.getByText("Record a promise")).toBeHidden();
  await page.goto(`/research/security/${id}?show=research#credibility`);
  await expect(page.getByText("Record a promise")).toBeVisible();
  await expect(page.getByRole("heading", { name: "Does management keep its word?" })).toBeInViewport();
  // An address from before the screen was split still opens at its section.
  await page.goto(`/research/security/${id}#notes`);
  await expect(parts.getByRole("link", { name: "My notes" })).toHaveAttribute("aria-current", "page");
  await expect(page.getByRole("heading", { name: "Notes", exact: true })).toBeInViewport();
  await parts.getByRole("link", { name: "Value" }).click();
  await page.getByRole("region", { name: "What it is worth" }).getByRole("link").click();
  await expect(page).toHaveURL(new RegExp(`/valuation\\?security=${id}$`));
  await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
});
