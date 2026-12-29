import { expect, type Page, test } from "@playwright/test";
import { MODULES } from "@/app/_shell/modules";

// Performance budgets (issue #108). Measured on the production build, so CI only.
// Sizes are uncompressed bytes as the browser runs them. Baseline on 2026-12-16 was about
// 460 KB of JavaScript per page (React and Next.js runtime) and up to 550 KB in total.
// Raise a budget only with a reason in the pull request.
// The HTML document itself is left out of the total: in CI it holds every account, holding and
// list that all the other end-to-end specs have created by then (dozens of accounts), so its size
// measures the test data rather than the page. It is reported as an annotation instead.
// JavaScript was 600 until 2026-12-29. The restyled Portfolio screens add about 17 KB to /portfolio: Next.js
// fetches the code of every linked screen in the background once the page works, so a tap opens it at once.
// Raised again from 620 the same day: Alerts now links back to More and Settings has three parts, so more
// linked screens are fetched ahead. Their forms are left out (later-forms.tsx). None of this holds up the page.
// The total was 900 until 2026-12-29 and counted the previews of linked screens Next.js fetches in the background.
// How many arrive before the page goes quiet depends on timing and on how many companies the other specs made (each
// linked company is one more), so the same code passed and failed. They are now counted apart, and the total covers
// what the page itself needs: 734 KB on /portfolio, the heaviest.
const BUDGET_KB = { javascript: 640, total: 760, ahead: 300 };

test.skip(!process.env.CI, "Budgets are measured on the production build in CI");

const PAGES = [...MODULES.map((m) => ({ name: m.label, path: m.href })), { name: "Sign in", path: "/login" }];

async function pageWeight(page: Page, path: string) {
  const sizes: Promise<{ script: boolean; document: boolean; ahead: boolean; bytes: number }>[] = [];
  page.on("response", (response) => {
    sizes.push(
      response
        .body()
        .then((body) => ({ script: response.request().resourceType() === "script", document: response.request().resourceType() === "document", ahead: "next-router-prefetch" in response.request().headers(), bytes: body.length }))
        .catch(() => ({ script: false, document: false, ahead: false, bytes: 0 })), // redirects have no body
    );
  });
  await page.goto(path);
  await page.waitForLoadState("networkidle");
  const all = await Promise.all(sizes);
  const kb = (bytes: number) => Math.round(bytes / 1024);
  return {
    javascript: kb(all.filter((s) => s.script).reduce((sum, s) => sum + s.bytes, 0)),
    total: kb(all.filter((s) => !s.document && !s.ahead).reduce((sum, s) => sum + s.bytes, 0)),
    ahead: kb(all.filter((s) => s.ahead).reduce((sum, s) => sum + s.bytes, 0)),
    document: kb(all.filter((s) => s.document).reduce((sum, s) => sum + s.bytes, 0)),
  };
}

for (const { name, path } of PAGES) {
  test(`${name} page stays within its size budget`, async ({ page }) => {
    const weight = await pageWeight(page, path);
    test.info().annotations.push({ type: "weight", description: `${weight.javascript} KB JavaScript, ${weight.total} KB total without the ${weight.document} KB document and ${weight.ahead} KB fetched ahead` });
    expect(weight.javascript, `JavaScript on ${path} (KB)`).toBeLessThanOrEqual(BUDGET_KB.javascript);
    expect(weight.ahead, `Linked screens fetched ahead from ${path} (KB)`).toBeLessThanOrEqual(BUDGET_KB.ahead);
    expect(weight.total, `Everything but the HTML document and screens fetched ahead on ${path} (KB)`).toBeLessThanOrEqual(BUDGET_KB.total);
  });
}

test("pages are served compressed", async ({ request }) => {
  const res = await request.get("/login", { headers: { "accept-encoding": "gzip, br" } });
  expect(res.headers()["content-encoding"]).toMatch(/gzip|br/);
});
