import { describe, expect, it } from "vitest";
import { checkSourceUrl, excerptFound, pageText, unsafeUrlReason, type FetchLike } from "./check-url";

// Recorded-style responses; no network in tests.
const respond =
  (routes: Record<string, () => Response>): FetchLike =>
  async (url) => {
    const r = routes[url] ?? (url.endsWith("/robots.txt") ? () => new Response("", { status: 404 }) : undefined);
    if (!r) throw new Error(`unexpected ${url}`);
    return r();
  };

describe("unsafeUrlReason", () => {
  it("allows ordinary https addresses only", () => {
    expect(unsafeUrlReason("https://www.example.com/report.pdf")).toBeNull();
    expect(unsafeUrlReason("http://www.example.com/")).toMatch(/https/);
    expect(unsafeUrlReason("https://127.0.0.1/")).toMatch(/IP/);
    expect(unsafeUrlReason("https://[::1]/")).toMatch(/IP/);
    expect(unsafeUrlReason("https://localhost/")).toMatch(/local/);
    expect(unsafeUrlReason("https://db.internal/")).toMatch(/local/);
    expect(unsafeUrlReason("https://user:pw@example.com/")).toMatch(/user name/);
    expect(unsafeUrlReason("https://example.com:8443/")).toMatch(/port/);
    expect(unsafeUrlReason("not a url")).toMatch(/valid/);
  });
});

describe("checkSourceUrl", () => {
  it("records a reachable PDF with its hash and size", async () => {
    const pdf = new TextEncoder().encode("%PDF-1.7 made-up");
    const check = await checkSourceUrl("https://example.com/annual-report.pdf", respond({ "https://example.com/annual-report.pdf": () => new Response(pdf, { headers: { "content-type": "application/pdf" } }) }));
    expect(check).toMatchObject({ outcome: "reachable", httpStatus: 200, contentType: "application/pdf", bytesRead: pdf.byteLength, truncated: false, text: null });
    expect(check.sha256).toMatch(/^[0-9a-f]{64}$/);
    expect(check.note).toBe("Reachable: PDF, 1 KB.");
  });

  it("follows a redirect after checking the new address", async () => {
    const check = await checkSourceUrl(
      "https://example.com/old",
      respond({
        "https://example.com/old": () => new Response(null, { status: 301, headers: { location: "/new" } }),
        "https://example.com/new": () => new Response("<html><body><p>Revenue rose 12%</p><script>x()</script></body></html>", { headers: { "content-type": "text/html; charset=utf-8" } }),
      }),
    );
    expect(check).toMatchObject({ outcome: "reachable", finalUrl: "https://example.com/new", contentType: "text/html", text: "Revenue rose 12%" });
  });

  it("refuses a redirect to a local address", async () => {
    const check = await checkSourceUrl("https://example.com/go", respond({ "https://example.com/go": () => new Response(null, { status: 302, headers: { location: "https://10.0.0.1/admin" } }) }));
    expect(check.outcome).toBe("refused");
  });

  it("leaves sites that keep programs out for ollie to open", async () => {
    const never = respond({});
    expect((await checkSourceUrl("https://someone.substack.com/p/note", never)).outcome).toBe("refused");
    const closed = respond({ "https://closed.example.com/robots.txt": () => new Response("User-agent: *\nDisallow: /") });
    expect(await checkSourceUrl("https://closed.example.com/a", closed)).toMatchObject({ outcome: "refused", httpStatus: null, bytesRead: 0 });
    const moved = respond({ "https://example.com/short": () => new Response(null, { status: 302, headers: { location: "https://stockanalysis.com/x" } }) });
    expect((await checkSourceUrl("https://example.com/short", moved)).note).toMatch(/Open it yourself/);
  });

  it("reports a missing page, a blocked check and a PDF link that returns a web page", async () => {
    const f = respond({
      "https://example.com/gone.pdf": () => new Response("no", { status: 404 }),
      "https://example.com/blocked": () => new Response("no", { status: 403 }),
      "https://example.com/moved.pdf": () => new Response("<html>Login</html>", { headers: { "content-type": "text/html" } }),
    });
    expect((await checkSourceUrl("https://example.com/gone.pdf", f)).outcome).toBe("not_found");
    expect((await checkSourceUrl("https://example.com/blocked", f)).note).toMatch(/HTTP 403/);
    expect((await checkSourceUrl("https://example.com/moved.pdf", f)).outcome).toBe("wrong_type");
  });

  it("reports a site that does not answer", async () => {
    const check = await checkSourceUrl("https://example.com/slow", async () => {
      throw new Error("timeout");
    });
    expect(check.outcome).toBe("unreachable");
  });
});

describe("excerpt matching", () => {
  it("ignores case, curly quotes, dashes and spacing", () => {
    const text = pageText("<p>The company’s  revenue rose 12% —  a record.</p>");
    expect(excerptFound(text, "company's revenue rose 12% - a record")).toBe(true);
    expect(excerptFound(text, "revenue fell")).toBe(false);
    expect(excerptFound(text, "  ")).toBe(false);
  });
});
