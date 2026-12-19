import { expect, test } from "@playwright/test";
import { exampleResearchFile } from "@/core/research/fixtures/example-report";

// Needs the e2e database (scripts/e2e/setup-database.sh). Made-up research only.
test.skip(!process.env.DATABASE_URL, "No database for end-to-end tests in this environment");

test("make instructions, import research, review, publish", async ({ page }) => {
  await page.goto("/research");

  // Step 1: the instructions to paste into a Claude chat.
  await page.getByLabel("Code").fill("egx");
  await page.getByLabel("Company name").fill("Example Graphite Ltd");
  await page.getByRole("button", { name: "Make instructions" }).click();
  await expect(page.getByLabel("Research instructions")).toHaveValue(/Research Example Graphite Ltd \(ASX: EGX\)/);

  // Step 2: an invalid file is refused with its problems listed.
  const file = exampleResearchFile();
  const broken = { ...file, sections: { ...file.sections, assessment: { ...file.sections.assessment, ratings: [] } } };
  await page.getByLabel("Or paste the file's contents").fill(JSON.stringify(broken));
  await page.getByRole("button", { name: "Check", exact: true }).click();
  await expect(page.getByRole("status")).toContainText("The research file has problems");
  await expect(page.getByText("The assessment must rate")).toBeVisible();

  // A valid file (unique per run) is checked, then imported as a draft.
  const summary = `Made-up research ${Date.now()}.`;
  await page.getByLabel("Or paste the file's contents").fill(JSON.stringify({ ...file, summary }));
  await page.getByRole("button", { name: "Check", exact: true }).click();
  await expect(page.getByRole("status")).toContainText("The file is valid");
  await page.getByRole("button", { name: "Import as draft" }).click();

  await expect(page).toHaveURL(/\/research\/[0-9a-f-]{36}$/);
  await expect(page.getByRole("heading", { level: 1 })).toContainText("Example Graphite Ltd (made-up)");
  await expect(page.getByText(summary)).toBeVisible();
  await expect(page.getByRole("heading", { name: "Why this could fail" })).toBeVisible();
  await expect(page.getByText("has not been reviewed")).toBeVisible();
  await page.getByText("2 claims").first().click();
  await expect(page.getByText("2. Company-reported historical information").first()).toBeVisible();

  // Evidence review (D-038): no claim checked yet; marking one updates the summary.
  await expect(page.getByText(/0 of \d+ claims checked/)).toBeVisible();
  const firstReview = page.getByRole("group", { name: /^Review claim / }).first();
  await firstReview.getByRole("button", { name: "Checked" }).click();
  await expect(page.getByText(/1 of \d+ claims checked/)).toBeVisible();
  await expect(firstReview.getByRole("button", { name: "Checked" })).toHaveAttribute("aria-pressed", "true");

  // Publish: a review date is suggested (no statements stored, so six months on).
  await expect(page.getByText("Suggested: 6 months after publishing")).toBeVisible();
  await expect(page.getByLabel("Review again by")).toHaveValue(/^\d{4}-\d{2}-\d{2}$/);
  const reviewBy = await page.getByLabel("Review again by").inputValue();
  // The review controls disappear and the version is marked published.
  const needsSummary = page.getByLabel("What changed since the last published version, and why");
  if (await needsSummary.isVisible()) await needsSummary.fill("End-to-end test run.");
  await page.getByRole("button", { name: "Publish this version" }).click();
  await expect(page.getByText(/Version \d+ · Published \d{4}-\d{2}-\d{2}/)).toBeVisible();
  await expect(page.getByRole("button", { name: "Publish this version" })).toHaveCount(0);
  await expect(page.getByText(`review by ${reviewBy}`)).toBeVisible();

  // Analyst view (issue #248): metrics to track, and a catalyst copied to the calendar once.
  const analyst = page.getByRole("region", { name: "Analyst view" });
  await expect(analyst).toContainText("Cash at bank");
  await expect(analyst).toContainText("worrying below 20 A$m");
  const addCatalyst = analyst.getByRole("button", { name: "Add to catalyst calendar: Made-up feasibility study release" });
  if (await addCatalyst.isVisible()) await addCatalyst.click();
  await expect(analyst.getByText("In the catalyst calendar")).toBeVisible();
  const publishedUrl = page.url();

  // Refresh: instructions carry this version for checking.
  await page.getByRole("button", { name: "Make refresh instructions" }).click();
  await expect(page.getByLabel("Refresh instructions")).toHaveValue(/Orion already holds version \d+ of this research/);

  // Thesis, decision and note on the security's page.
  await page.getByRole("link", { name: "Thesis, decisions and notes" }).click();
  await expect(page.getByRole("heading", { name: "Thesis" })).toBeVisible();
  const thesis = `Funded to a feasibility study ${Date.now()}.`;
  await page.getByRole("textbox", { name: "Thesis", exact: true }).fill(thesis);
  await page.getByLabel("What would change my mind").fill("The study shows costs above peers.");
  await page.getByRole("button", { name: "Save as new thesis version" }).click();
  await expect(page.getByText(thesis)).toBeVisible();
  // A buy needs a valuation with probabilities and a risk tier first (issue #192).
  await page.getByRole("combobox", { name: "Decision", exact: true }).selectOption("buy");
  await page.getByLabel("Reasons").fill("Looks cheap.");
  await page.getByRole("button", { name: "Record decision" }).click();
  await expect(page.getByText(/Not recorded\. Value the company first/)).toBeVisible();
  await page.getByRole("combobox", { name: "Decision", exact: true }).selectOption("watch");
  await page.getByLabel("Reasons").fill("Wait for the study.");
  await page.getByRole("button", { name: "Record decision" }).click();
  await expect(page.getByRole("table", { name: "Decisions, newest first" })).toContainText("Wait for the study.");
  await page.getByRole("textbox", { name: "Note", exact: true }).fill("Check offtake terms.");
  await page.getByRole("button", { name: "Add note" }).click();
  await expect(page.getByText("Check offtake terms.")).toBeVisible();

  await page.getByRole("link", { name: "Research library" }).click();
  await expect(page.getByRole("cell", { name: /EGX/ })).toBeVisible();

  // Importing the refreshed file makes a new draft linked to the published version; tidy it away.
  await page.getByLabel("Or paste the file's contents").fill(JSON.stringify({ ...file, summary: `Refreshed ${summary}` }));
  await page.getByRole("button", { name: "Check", exact: true }).click();
  await page.getByRole("button", { name: "Import as draft" }).click();
  await expect(page.getByText(`Refreshed ${summary}`)).toBeVisible();
  await expect(page.getByRole("link", { name: /^version \d+$/ })).toHaveAttribute("href", new URL(publishedUrl).pathname);
  await page.getByRole("button", { name: "Delete this draft" }).click();
  await expect(page).toHaveURL(/\/research$/);
});
