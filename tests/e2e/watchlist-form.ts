import { expect, type Page } from "@playwright/test";

/** The form is open on a first visit and folded once there is a list. */
export async function openNewList(page: Page) {
  const fold = page.getByText("Make another watchlist");
  await expect(fold.or(page.getByLabel("Watchlist name")).first()).toBeVisible();
  if (await fold.isVisible()) await fold.click();
}
