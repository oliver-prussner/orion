import { expect, test } from "@playwright/test";

const MODULE_LABELS = [
  "Dashboard",
  "Research",
  "Chat",
  "Portfolio",
  "Comparisons",
  "Valuation",
  "Watchlists",
  "Automations",
  "Settings",
];

test("app shell shows all nine modules and navigates between them", async ({ page }) => {
  await page.goto("/");
  const nav = page.getByRole("navigation", { name: "Modules" });
  await expect(nav.getByRole("link")).toHaveText(MODULE_LABELS);
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Dashboard");

  await nav.getByRole("link", { name: "Portfolio" }).click();
  await expect(page).toHaveURL("/portfolio");
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Portfolio");
  await expect(nav.getByRole("link", { name: "Portfolio" })).toHaveAttribute("aria-current", "page");
});

test("web app manifest is served", async ({ request }) => {
  const res = await request.get("/manifest.webmanifest");
  expect(res.ok()).toBe(true);
  expect((await res.json()).name).toBe("Orion");
});
