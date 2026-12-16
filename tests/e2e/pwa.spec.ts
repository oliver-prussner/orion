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

  await context.setOffline(false);
  await page.getByRole("button", { name: "Try again" }).click();
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Portfolio");
});
