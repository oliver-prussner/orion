import { expect, test, type Page } from "@playwright/test";

test.use({ viewport: { width: 390, height: 700 }, hasTouch: true, isMobile: true });

/** Opens Orion the way the Home Screen does; a test browser can't be installed. */
async function fromHomeScreen(page: Page) {
  await page.addInitScript(() => {
    const real = window.matchMedia.bind(window);
    window.matchMedia = (q) => (q.includes("display-mode: standalone") ? real("all") : real(q));
  });
}

/** Drags one finger down the screen by `distance`, and leaves it there. */
async function drag(page: Page, distance: number) {
  const finger = await page.context().newCDPSession(page);
  const at = (y: number) => [{ x: 200, y }];
  await finger.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: at(100) });
  for (let y = 8; y <= distance; y += 8) await finger.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: at(100 + y) });
  return () => finger.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
}

const words = (page: Page) => page.getByText(/^(Pull to refresh|Let go to refresh|Refreshing|Up to date)$/);
const slid = (page: Page) => page.locator("#main").evaluate((el) => el.style.transform);

test("pulling down far enough reads the screen again", async ({ page }) => {
  await fromHomeScreen(page);
  await page.goto("/more");
  await page.waitForLoadState("networkidle");
  const letGo = await drag(page, 160);
  await expect(words(page)).toHaveText("Let go to refresh");
  const read = page.waitForRequest((r) => r.url().includes("/more") && r.headers()["rsc"] !== undefined);
  await letGo();
  await read;
  await expect(words(page)).toHaveText("Up to date");
  await expect(words(page)).toBeHidden();
  expect(await slid(page)).toBe("");
});

test("a short pull closes again and reads nothing", async ({ page }) => {
  await fromHomeScreen(page);
  await page.goto("/more");
  await page.waitForLoadState("networkidle");
  const letGo = await drag(page, 64);
  await expect(words(page)).toHaveText("Pull to refresh");
  await letGo();
  await expect(words(page)).toBeHidden();
  expect(await slid(page)).toBe("");
});

test("in a browser tab the browser's own refresh is left alone", async ({ page }) => {
  await page.goto("/more");
  await page.waitForLoadState("networkidle");
  const letGo = await drag(page, 160);
  await expect(words(page)).toBeHidden();
  await letGo();
});
