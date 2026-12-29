import { expect, test } from "@playwright/test";

// The service worker only registers in production builds (CI tests the production server).
test.skip(!process.env.CI, "Service worker is registered in production builds only");

test("installed app manifest has shortcuts and a stable id", async ({ request }) => {
  const manifest = await (await request.get("/manifest.webmanifest")).json();
  expect(manifest.id).toBe("/");
  expect(manifest.shortcuts.map((s: { url: string }) => s.url)).toEqual(["/portfolio", "/research", "/watchlists"]);
});

test("offline, a page load shows the offline page instead of stale figures", async ({ page, context }) => {
  await page.goto("/");
  await page.evaluate(async () => {
    await navigator.serviceWorker.ready;
    if (!navigator.serviceWorker.controller) {
      await new Promise((resolve) => navigator.serviceWorker.addEventListener("controllerchange", resolve, { once: true }));
    }
  });

  await context.setOffline(true);
  await page.goto("/portfolio");
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("You're offline");
  await expect(page.getByText("keeps no copies of figures")).toBeVisible();
  await expect(page.getByRole("button", { name: "Try again" })).toBeVisible();

  await context.setOffline(false);
  // It opens the page again by itself; the button is for when that does not happen.
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Portfolio");
});

test.describe("without the service worker", () => {
  test.use({ serviceWorkers: "block" });

  test("the offline page keeps asking when the connection is back before Orion answers", async ({ page }) => {
    const offline = await (await page.request.get("/offline.html")).text();
    let opened = 0;
    await page.route("**/portfolio", (route) => (++opened === 1 ? route.fulfill({ contentType: "text/html", body: offline }) : route.continue()));
    let asked = 0;
    await page.route("**/manifest.webmanifest", (route) => (++asked <= 2 ? route.abort() : route.continue()));

    await page.goto("/portfolio");
    await expect(page.getByRole("heading", { level: 1 })).toHaveText("You're offline");
    await expect(page.getByRole("heading", { level: 1 })).toHaveText("Portfolio", { timeout: 15_000 });
    expect(asked).toBeGreaterThanOrEqual(3);
  });
});
