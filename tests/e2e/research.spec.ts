import { expect, test } from "@playwright/test";
import postgres from "postgres";
import { exampleResearchFile } from "@/core/research/fixtures/example-report";

// Needs the e2e database (scripts/e2e/setup-database.sh). Made-up research only.
test.skip(!process.env.DATABASE_URL, "No database for end-to-end tests in this environment");

test("make instructions, import research, review, publish", async ({ page }) => {
  await page.goto("/research");

  // Step 1: the instructions to paste into a Claude chat.
  await page.getByText("Make instructions for Claude").click();
  await page.getByLabel("Code", { exact: true }).fill("egx");
  await page.getByLabel("Company name").fill("Example Graphite Ltd");
  await page.getByLabel("Company type").selectOption({ label: "Mineral explorer or developer" });
  await page.getByRole("button", { name: "Make instructions" }).click();
  await expect(page.getByLabel("Research instructions")).toHaveValue(/Research Example Graphite Ltd \(ASX: EGX\)/);
  await expect(page.getByLabel("Research instructions")).toHaveValue(/Company type playbook \(explorer, version 1\)/);

  // Step 2: an invalid file is refused with its problems listed.
  await page.getByText("Import a research file").click();
  const file = exampleResearchFile();
  const broken = { ...file, sections: { ...file.sections, assessment: { ...file.sections.assessment, ratings: [] } } };
  await page.getByLabel("Or paste the file's contents").fill(JSON.stringify(broken));
  await page.getByRole("button", { name: "Check", exact: true }).click();
  await expect(page.getByRole("status").filter({ hasText: "The research file has problems" })).toBeVisible();
  await expect(page.getByText("The assessment must rate")).toBeVisible();

  // A valid file (unique per run) is checked, then imported as a draft.
  const summary = `Made-up research ${Date.now()}.`;
  await page.getByLabel("Or paste the file's contents").fill(JSON.stringify({ ...file, summary }));
  await page.getByRole("button", { name: "Check", exact: true }).click();
  await expect(page.getByRole("status")).toContainText("The file is valid");
  await page.getByRole("button", { name: "Import as draft" }).click();

  await expect(page).toHaveURL(/\/research\/[0-9a-f-]{36}$/);
  // The conclusion comes before the detail, and a rating opens to say why.
  await expect(page.getByRole("article").getByRole("heading", { level: 2 }).first()).toHaveText("Overall assessment");
  const rating = page.getByRole("list", { name: "Ratings" }).getByRole("listitem").first();
  await expect(rating.getByText(/^Uncertainty:/)).toBeHidden();
  await rating.locator("summary").click();
  await expect(rating.getByText(/^Uncertainty:/)).toBeVisible();
  await expect(page.getByRole("heading", { level: 1 })).toContainText("Example Graphite Ltd (made-up)");
  await expect(page.getByText(summary)).toBeVisible();
  await expect(page.getByRole("heading", { name: "Why this could fail" })).toBeVisible();
  await expect(page.getByText("has not been reviewed")).toBeVisible();
  // Figure audit (issue #239): the reported revenue is checked against stored statements; none are stored for this made-up company.
  const figureCheck = page.getByRole("region", { name: "Figures against stored statements" });
  await expect(figureCheck).toContainText("0 of 1 reported figure match");
  await expect(figureCheck.getByRole("list", { name: "Figure check" })).toContainText("Period not stored");
  await page.locator("summary", { hasText: "2 claims" }).first().click();
  await expect(page.getByText("2. Company-reported historical information").first()).toBeVisible();

  // Evidence review (D-038): no claim checked yet; marking one updates the summary.
  await expect(page.getByText(/0 of \d+ claims checked/)).toBeVisible();
  const firstReview = page.getByRole("group", { name: /^Review claim / }).first();
  await firstReview.getByRole("button", { name: "Checked" }).click();
  await expect(page.getByText(/1 of \d+ claims checked/)).toBeVisible();
  await expect(firstReview.getByRole("button", { name: "Checked" })).toHaveAttribute("aria-pressed", "true");

  // A check Claude saved through the connector (issue #238) waits as a draft; accepting it records a review.
  const versionId = page.url().split("/").pop()!;
  const sql = postgres(process.env.DATABASE_URL!, { max: 1 });
  try {
    await sql`
      insert into claim_checks (user_id, claim_id, verdict, excerpt, source_read_on, checked_by)
      select l.user_id, l.claim_id, 'supported', 'Made-up passage', '2026-12-19', 'Claude via the Orion connector'
      from claim_links l join research_sections s on s.id = l.research_section_id
      where s.version_id = ${versionId} and l.ref = 'C2' limit 1`;
  } finally {
    await sql.end();
  }
  await page.reload();
  await expect(page.getByText(/Claude checked 1 claim against their sources: 1 supported \(100%\) · 1 waiting for you\./)).toBeVisible();
  const draftCheck = page.getByRole("group", { name: "Claude's check of claim C2", includeHidden: true });
  await page.locator("details", { has: draftCheck }).locator("summary").click();
  await draftCheck.getByRole("button", { name: "Accept" }).click();
  await expect(page.getByText(/2 of \d+ claims checked/)).toBeVisible();
  await expect(page.getByText(/Claude checked 1 claim against their sources: 1 supported \(100%\)\./)).toBeVisible();

  // Several checks at once (D-091): one press takes those that match; one that does not is only linked.
  const more = postgres(process.env.DATABASE_URL!, { max: 1 });
  try {
    await more`
      insert into claim_checks (user_id, claim_id, verdict, excerpt, source_read_on, checked_by)
      select distinct on (l.claim_id) l.user_id, l.claim_id, (case l.ref when 'C4' then 'supported' else 'contradicted' end)::claim_check_verdict, 'Made-up passage', '2026-12-20'::date, 'Claude via the Orion connector'
      from claim_links l join research_sections s on s.id = l.research_section_id
      where s.version_id = ${versionId} and l.ref in ('C3', 'C4')`;
  } finally {
    await more.end();
  }
  await page.goto("/research/waiting#claim-checks");
  const checksCard = page.locator("#claim-checks");
  await expect(checksCard.getByRole("list", { name: "Claims that match" })).toContainText("1 claim");
  await checksCard.getByRole("button", { name: /^Accept (it|all \d+)$/ }).click();
  await expect(checksCard).toContainText("marked as checked");
  await checksCard.locator(`a[href="/research/${versionId}#C3"]`).click();
  await expect(page.locator("li#C3").first()).toBeVisible();
  await expect(page.getByText(/3 of \d+ claims checked/)).toBeVisible();
  await page.goto(`/research/${versionId}`);

  // Publish: a review date is suggested (no statements stored, so six months on).
  await expect(page.getByText("Suggested: 6 months after you accept it")).toBeVisible();
  await expect(page.getByLabel("Review again by")).toHaveValue(/^\d{4}-\d{2}-\d{2}$/);
  const reviewBy = await page.getByLabel("Review again by").inputValue();
  // The review controls disappear and the version is marked published.
  const needsSummary = page.getByLabel("What changed since the last version you accepted, and why");
  if (await needsSummary.isVisible()) await needsSummary.fill("End-to-end test run.");
  await page.getByRole("button", { name: "Accept this report" }).click();
  await expect(page.getByText(/Report, version \d+\. Accepted \d+ \w+ \d{4}/)).toBeVisible();
  await expect(page.getByRole("button", { name: "Accept this report" })).toHaveCount(0);
  const readAgain = page.locator("dl div", { hasText: "Read again by" });
  await expect(readAgain).toContainText(reviewBy.slice(0, 4));

  // Analyst view (issue #248): metrics to track, and a catalyst copied to the calendar once.
  const analyst = page.getByRole("region", { name: "Analyst view" });
  await expect(analyst).toContainText("Cash at bank");
  await expect(analyst).toContainText("worrying below 20 A$m");
  const addCatalyst = analyst.getByRole("button", { name: "Add to calendar Made-up feasibility study release" });
  if (await addCatalyst.isVisible()) await addCatalyst.click();
  await expect(analyst.getByText("In the catalyst calendar")).toBeVisible();
  const publishedUrl = page.url();

  // Source track record (spec §18): guidance claim C3 is settled as partly true and counts for its publisher.
  const outcomeForm = page.getByRole("form", { name: "Record outcome of claim C3", includeHidden: true });
  const c3 = page.locator("li#C3");
  const c3List = page.locator("details", { has: c3 }).first();
  if (!(await c3List.evaluate((d) => (d as HTMLDetailsElement).open))) await c3List.locator("summary").first().click();
  await c3.getByText("Did it come true?").click();
  await outcomeForm.getByLabel("Outcome").selectOption("partly");
  await outcomeForm.getByLabel("Settled on").fill("2026-12-20");
  await outcomeForm.getByLabel("What showed it").fill("Made-up study: costs mid-range");
  await outcomeForm.getByRole("button", { name: "Record" }).click();
  await expect(c3.getByText("Partly came true")).toBeVisible();
  await page.goto("/research/sources");
  await expect(page.getByRole("heading", { name: "Which sources have been right" })).toBeVisible();
  await expect(page.getByRole("main")).toContainText(/\d+ right, [1-9]\d* partly, \d+ wrong/);
  await page.goto(publishedUrl);

  // Refresh: instructions carry this version for checking.
  await page.getByRole("button", { name: "Make refresh instructions" }).click();
  await expect(page.getByLabel("Refresh instructions")).toHaveValue(/Orion already holds version \d+ of this research/);

  // Thesis, decision and note on the security's page.
  await page.getByRole("link", { name: "Your reasons, decisions and notes" }).click();
  await expect(page.getByRole("heading", { name: "Your reasons for owning it" })).toBeVisible();
  const thesis = `Funded to a feasibility study ${Date.now()}.`;
  await page.getByText("Write your reasons").click();
  await page.getByLabel("Why own it").fill(thesis);
  await page.getByLabel("What would change my mind").fill("The study shows costs above peers.");
  await page.getByRole("combobox", { name: "Conviction" }).selectOption("4");
  await page.getByRole("button", { name: "Save my reasons" }).click();
  const thesisSection = page.getByRole("region", { name: "Your reasons for owning it" });
  await expect(thesisSection.getByRole("paragraph").filter({ hasText: thesis })).toBeVisible();
  await expect(thesisSection.getByText(/conviction 4 of 5/)).toBeVisible();
  // A buy needs a valuation with probabilities and a risk tier first (issue #192).
  await page.getByText("Record a decision").click();
  await expect(page.getByLabel(/^Buy anyway/)).toBeHidden();
  await page.getByRole("combobox", { name: "Decision", exact: true }).selectOption("buy");
  await expect(page.getByLabel(/^Buy anyway/)).toBeVisible();
  await page.getByRole("textbox", { name: "Reasons" }).fill("Looks cheap.");
  await page.getByRole("button", { name: "Record decision" }).click();
  await expect(page.getByText(/Not recorded\. Value the company first/)).toBeVisible();
  // A refused form keeps what was typed.
  await expect(page.getByRole("textbox", { name: "Reasons" })).toHaveValue("Looks cheap.");
  await page.getByRole("combobox", { name: "Decision", exact: true }).selectOption("watch");
  await page.getByRole("textbox", { name: "Reasons" }).fill("Wait for the study.");
  await page.getByRole("button", { name: "Record decision" }).click();
  await expect(page.getByRole("list", { name: "Decisions, newest first" })).toContainText("Wait for the study.");
  await page.getByText("Add a note").click();
  await page.getByRole("textbox", { name: "Note", exact: true }).fill("Check offtake terms.");
  await page.getByRole("button", { name: "Add note" }).click();
  await expect(page.getByText("Check offtake terms.")).toBeVisible();

  const parts = page.getByRole("navigation", { name: "Parts of this company" });
  await parts.getByRole("link", { name: "Research" }).click();
  await expect(page.getByRole("list", { name: "Timeline" })).toContainText("Your reasons, version 1, conviction 4 of 5");

  await page.getByRole("main").getByRole("link", { name: "Companies", exact: true }).click();
  await expect(page.getByRole("list", { name: "Not on your watchlist" }).getByRole("listitem").filter({ hasText: "EGX" })).toBeVisible();

  // Importing the refreshed file makes a new draft linked to the published version; tidy it away.
  await page.getByText("Import a research file").click();
  await page.getByLabel("Or paste the file's contents").fill(JSON.stringify({ ...file, summary: `Refreshed ${summary}` }));
  await page.getByRole("button", { name: "Check", exact: true }).click();
  await page.getByRole("button", { name: "Import as draft" }).click();
  await expect(page.getByText(`Refreshed ${summary}`, { exact: true })).toBeVisible();
  await expect(page.getByRole("link", { name: /^version \d+$/ })).toHaveAttribute("href", new URL(publishedUrl).pathname);
  await page.getByRole("button", { name: "Delete this draft" }).click();
  await expect(page).toHaveURL(/\/research$/);
});
