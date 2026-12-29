import { axeBuilder } from "./axe";
import { expect, test } from "@playwright/test";
import postgres from "postgres";

// Needs the e2e database (scripts/e2e/setup-database.sh). Made-up companies only.
test.skip(!process.env.DATABASE_URL, "No database for end-to-end tests in this environment");

test("link a company to a competitor and a commodity, see related companies, end a link", async ({ page }) => {
  const suffix = String(Date.now()).slice(-4);
  const [a, b, c] = [`LA${suffix}`, `LB${suffix}`, `LC${suffix}`];
  const sql = postgres(process.env.DATABASE_URL!, { max: 1 });
  const ids: Record<string, string> = {};
  try {
    for (const code of [a, b, c]) {
      const [row] = await sql<{ id: string }[]>`
        insert into securities (exchange_id, ticker, name, type, currency)
        select id, ${code}, ${`LINK TEST ${code} LTD`}, 'stock', 'AUD' from exchanges where code = 'ASX' returning id`;
      ids[code] = row!.id;
    }
  } finally {
    await sql.end();
  }
  const commodity = `Test metal ${suffix}`;
  const section = page.getByRole("region", { name: "Links to other companies and themes" });
  const form = page.getByRole("form", { name: "Add a link" });

  async function addLink(onPage: string, relation: string, otherKind: string, other: string, basis: string, source?: string) {
    await page.goto(`/research/security/${ids[onPage]}?show=research`);
    await section.getByRole("heading", { name: "Links to other companies" }).click();
    await section.getByText("Add a link").click();
    await form.locator("select[name=relation]").selectOption({ label: relation });
    await form.locator("select[name=otherKind]").selectOption({ label: otherKind });
    await form.getByLabel("Code or name").fill(other);
    await form.locator("select[name=category]").selectOption({ label: basis });
    if (source) {
      await form.getByLabel("Source address").fill(source);
      await form.getByLabel("Source title").fill("Made-up announcement");
    }
    await form.getByRole("button", { name: "Add link" }).click();
    await expect(form.getByRole("status")).toHaveText("Link added.");
  }

  // A fact needs a source.
  await page.goto(`/research/security/${ids[a]}?show=research`);
  await section.getByRole("heading", { name: "Links to other companies" }).click();
  await section.getByText("Add a link").click();
  await form.getByLabel("Code or name").fill(`ASX:${b}`);
  await form.locator("select[name=category]").selectOption({ label: "Company reported" });
  await form.getByRole("button", { name: "Add link" }).click();
  await expect(form.getByRole("status")).toContainText("A fact needs its source");

  await addLink(a, "competes with", "Listed company (code)", `ASX:${b}`, "My inference (no source needed)");
  await addLink(a, "is exposed to", "Commodity", commodity, "Company reported", "https://example.com/made-up-announcement");
  await addLink(c, "is exposed to", "Commodity", commodity.toUpperCase(), "Speculation (no source needed)");

  await page.goto(`/research/security/${ids[a]}?show=research`);
  await section.getByRole("heading", { name: "Links to other companies" }).click();
  const links = section.getByRole("list", { name: "Current links" });
  await expect(links).toContainText(`ASX:${a} competes with ASX:${b}`);
  await expect(links).toContainText(`ASX:${a} is exposed to ${commodity}`);
  await expect(links.getByRole("link", { name: "Made-up announcement" })).toHaveAttribute("href", "https://example.com/made-up-announcement");
  const related = section.getByRole("list", { name: "Related listed companies" });
  await expect(related).toContainText(`ASX:${b} (competes with)`);
  await expect(related).toContainText(`ASX:${c} (linked through ${commodity})`);

  const results = await (await axeBuilder(page)).withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"]).analyze();
  expect(results.violations.map((v) => v.id)).toEqual([]);

  // The commodity's own page lists both companies (one entity despite the different letter case).
  const commodityHref = await links.getByRole("link", { name: commodity }).getAttribute("href");
  await page.goto(commodityHref!);
  await expect(page.getByRole("heading", { level: 1 })).toContainText(commodity);
  await expect(page.getByRole("region", { name: "Linked companies" })).toContainText(`${commodity} affects ASX:${a}`);
  await expect(page.getByRole("region", { name: "Linked companies" })).toContainText(`${commodity} affects ASX:${c}`);

  // Ending the competitor link keeps it in history and drops the related company.
  await page.goto(`/research/security/${ids[a]}?show=research`);
  await section.getByRole("heading", { name: "Links to other companies" }).click();
  const competitor = links.getByRole("listitem").filter({ hasText: `competes with ASX:${b}` });
  await competitor.getByRole("button", { name: "End" }).click();
  await expect(section.getByText("Ended links (1)")).toBeVisible();
  await expect(related).not.toContainText(`ASX:${b}`);
});
