import AxeBuilder from "@axe-core/playwright";
import { expect, type Page } from "@playwright/test";

/**
 * An axe accessibility check for the page, started only once the page has its
 * <title>. Next.js streams the title in after a Server Action or a client
 * navigation, so a scan straight after one could catch the gap and report
 * `document-title` (it made CI flaky). Use this instead of `new AxeBuilder`.
 */
export async function axeBuilder(page: Page): Promise<AxeBuilder> {
  await expect(page).toHaveTitle(/\S/);
  return new AxeBuilder({ page });
}
