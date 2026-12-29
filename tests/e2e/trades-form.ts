import type { Locator, Page } from "@playwright/test";

/** Adds an account on the Trades screen, where the form is folded once there is an account. */
export async function addAccount(page: Page, name: string): Promise<Locator> {
  await page.goto("/portfolio/trades");
  const form = page.getByText(/^Add (your|another) account$/);
  if ((await form.textContent()) === "Add another account") await form.click();
  await page.getByLabel("Account name").fill(name);
  await page.getByRole("button", { name: "Add account" }).click();
  return page.getByRole("article", { name: new RegExp(name) });
}

export const openByHand = (account: Locator) => account.getByRole("heading", { name: "Add one by hand" }).click();
export const openImport = (account: Locator) => account.getByRole("heading", { name: "Import from CommSec" }).click();
