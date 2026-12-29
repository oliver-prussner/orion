import { expect, test } from "@playwright/test";

/** Counts what moves on the page itself, for the page to hand back. */
const count = () => {
  Object.assign(window, { played: 0 });
  const animate = Element.prototype.animate;
  Element.prototype.animate = function (...args) {
    (window as unknown as { played: number }).played += 1;
    return animate.apply(this, args);
  };
};
const moved = () => (window as unknown as { played: number }).played > 0;

test.describe("with movement on", () => {
  test.use({ contextOptions: { reducedMotion: "no-preference" }, viewport: { width: 390, height: 600 } });

  test("sections rise as they scroll into view and end exactly where they belong", async ({ page }) => {
    await page.addInitScript(count);
    await page.goto("/more");
    // The movement loads after the page; Lenis marks the page when it has.
    await expect(page.locator("html")).toHaveClass(/lenis/);
    await page.mouse.move(200, 300);
    await page.mouse.wheel(0, 2000);
    await expect.poll(() => page.evaluate(moved)).toBe(true);
    await expect
      .poll(() => page.evaluate(() => [...document.querySelectorAll<HTMLElement>("main section")].every((el) => getComputedStyle(el).transform === "none" && getComputedStyle(el).opacity === "1")))
      .toBe(true);
  });
});

test("nothing moves when the device asks for less motion", async ({ page }) => {
  await page.addInitScript(count);
  await page.goto("/more");
  await page.waitForLoadState("networkidle");
  await page.mouse.wheel(0, 2000);
  await page.waitForTimeout(300);
  expect(await page.evaluate(moved)).toBe(false);
  await expect(page.locator("html")).not.toHaveClass(/lenis/);
});

test.describe("between screens", () => {
  test.use({ contextOptions: { reducedMotion: "no-preference" }, viewport: { width: 390, height: 844 } });

  /** Keeps the name of everything that slid, for the page to hand back. */
  const record = () => {
    const slid: string[] = [];
    Object.assign(window, { slid });
    const start = document.startViewTransition.bind(document);
    document.startViewTransition = (...args: Parameters<typeof start>) => {
      const transition = start(...args);
      transition.ready.then(
        () => slid.push(...document.getAnimations().map((a) => (a.effect as KeyframeEffect).pseudoElement ?? "")),
        () => {},
      );
      return transition;
    };
  };
  const slid = () => (window as unknown as { slid: string[] }).slid;

  test("the name of the row you tap slides to the title it opens", async ({ page }) => {
    await page.addInitScript(record);
    await page.goto("/more");
    await page.getByRole("main").getByRole("link", { name: /^Discover/ }).click();
    await expect(page.getByRole("heading", { level: 1, name: "Discover" })).toBeVisible();
    await expect.poll(() => page.evaluate(slid)).toContain("::view-transition-group(title-discover)");
  });

  test("the line under a tab slides to the next tab", async ({ page }) => {
    await page.addInitScript(record);
    await page.goto("/research/discover");
    await page.getByRole("main").getByRole("link", { name: "Ideas", exact: true }).click();
    await expect(page.getByRole("link", { name: "Ideas", exact: true })).toHaveAttribute("aria-current", "page");
    await expect.poll(() => page.evaluate(slid)).toContain("::view-transition-group(tab-discover)");
  });
});

test("the Companies page holds still while its list arrives", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.addInitScript(() => {
    const seen = { shift: 0 };
    Object.assign(window, { seen });
    new PerformanceObserver((list) => {
      for (const e of list.getEntries()) seen.shift += (e as unknown as { value: number }).value;
    }).observe({ type: "layout-shift", buffered: true });
  });
  await page.goto("/research");
  await expect(page.getByRole("status").filter({ hasText: "Loading" })).toHaveCount(0);
  await page.waitForTimeout(300);
  expect(await page.evaluate(() => (window as unknown as { seen: { shift: number } }).seen.shift)).toBeLessThan(0.1);
});
