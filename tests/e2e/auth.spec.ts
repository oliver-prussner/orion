import { expect, test } from "@playwright/test";

// Runs against a second server with no Supabase project and no test bypass, to
// prove the app fails closed: module pages are never shown without sign-in.
const LOCKED = `http://localhost:${process.env.ORION_E2E_LOCKED_PORT ?? 3101}`;

test("module pages are not served without sign-in when sign-in is not configured", async ({ request }) => {
  test.skip(!process.env.CI, "Needs the production build; runs in CI (playwright.config.ts).");
  for (const path of ["/", "/portfolio", "/settings"]) {
    const res = await request.get(`${LOCKED}${path}`, { maxRedirects: 0 });
    expect(res.status(), path).toBe(503);
  }
});

test("the sign-in page is reachable", async ({ page }) => {
  await page.goto("/login");
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Sign in");
  await expect(page.getByLabel("Email")).toBeVisible();
  await expect(page.getByRole("button", { name: "Email me a sign-in link" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Sign in with passkey" })).toBeVisible();
});

test("settings explains that passkeys need sign-in configured", async ({ page }) => {
  await page.goto("/settings");
  await expect(page.getByRole("heading", { name: "Passkeys" })).toBeVisible();
  await expect(page.getByText("Passkeys need sign-in to be configured")).toBeVisible();
});
