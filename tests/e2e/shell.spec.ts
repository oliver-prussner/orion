import { expect, test } from "@playwright/test";
import { MORE, PLACES } from "@/app/_shell/navigation";

test("the side menu on a computer reaches every screen it lists", async ({ page }) => {
  await page.goto("/");
  const nav = page.getByRole("navigation", { name: "Main" });
  await expect(nav.getByRole("link")).toHaveText([...PLACES.filter((p) => p.id !== "more").map((p) => p.label), ...MORE.flatMap((g) => g.links.map((l) => l.label))]);

  await nav.getByRole("link", { name: "Portfolio" }).click();
  await expect(page).toHaveURL("/portfolio");
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Portfolio");
  await expect(nav.getByRole("link", { name: "Portfolio" })).toHaveAttribute("aria-current", "page");
});

test.describe("on a phone", () => {
  test.use({ viewport: { width: 390, height: 844 } });

  test("five places sit at the bottom and More leads to the rest", async ({ page }) => {
    await page.goto("/");
    const bar = page.getByRole("navigation", { name: "Main" });
    await expect(bar.getByRole("link")).toHaveText(PLACES.map((p) => p.label));
    await expect(bar.getByRole("link", { name: "Today" })).toHaveAttribute("aria-current", "page");

    await bar.getByRole("link", { name: "More" }).click();
    await expect(page).toHaveURL("/more");
    await expect(page.getByRole("heading", { level: 1 })).toHaveText("More");
    for (const l of MORE.flatMap((g) => g.links)) await expect(page.locator("main").getByRole("link", { name: l.label })).toHaveAttribute("href", l.href);

    await page.locator("main").getByRole("link", { name: "Settings" }).click();
    await expect(page.getByRole("heading", { level: 1 })).toHaveText("Settings");
    await expect(bar.getByRole("link", { name: "More" })).toHaveAttribute("aria-current", "page");
  });

  test("sign-in shows no menu", async ({ page }) => {
    await page.goto("/login");
    await expect(page.getByRole("heading", { level: 1 })).toHaveText("Sign in");
    await expect(page.getByRole("navigation", { name: "Main" })).toHaveCount(0);
  });
});

test("web app manifest is served", async ({ request }) => {
  const res = await request.get("/manifest.webmanifest");
  expect(res.ok()).toBe(true);
  expect((await res.json()).name).toBe("Orion");
});
