import { expect, test } from "@playwright/test";

/** Whether the animation library has started: GSAP marks the elements it moves with _gsap. */
const moved = () => [...document.querySelectorAll("main section, main [data-motion]")].some((el) => "_gsap" in el);

test.describe("with movement on", () => {
  test.use({ contextOptions: { reducedMotion: "no-preference" }, viewport: { width: 390, height: 600 } });

  test("sections rise as they scroll into view and end exactly where they belong", async ({ page }) => {
    await page.goto("/more");
    // The libraries load after the page; Lenis marks the page when they have.
    await expect(page.locator("html")).toHaveClass(/lenis/);
    await page.mouse.move(200, 300);
    await page.mouse.wheel(0, 2000);
    await expect.poll(() => page.evaluate(moved)).toBe(true);
    await expect
      .poll(() => page.evaluate(() => [...document.querySelectorAll<HTMLElement>("main section")].every((el) => !el.style.transform && !el.style.opacity)))
      .toBe(true);
  });
});

test("nothing moves when the device asks for less motion", async ({ page }) => {
  await page.goto("/more");
  await page.waitForLoadState("networkidle");
  await page.mouse.wheel(0, 2000);
  await page.waitForTimeout(300);
  expect(await page.evaluate(moved)).toBe(false);
  await expect(page.locator("html")).not.toHaveClass(/lenis/);
});
