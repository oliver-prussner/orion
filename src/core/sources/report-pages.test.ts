import { describe, expect, it, vi } from "vitest";
import { buildPdfPages } from "./testing/build-pdf";
import { findInReport, quotesMissingFromReport, readReportPages, reportUrlProblem } from "./report-pages";

const REPORT = buildPdfPages([
  [{ text: "Example Ltd Annual Report", x: 40, y: 700 }],
  [
    { text: "Finance costs", x: 40, y: 700 },
    { text: "2026", x: 300, y: 720 },
    { text: "2025", x: 400, y: 720 },
    { text: "Interest on lease liabilities", x: 40, y: 680 },
    { text: "1,234", x: 300, y: 680 },
    { text: "(987)", x: 400, y: 680 },
  ],
]);

let n = 0;
/** A new address each time: the reader keeps the last report it opened. */
const address = () => `https://www.example.com/report-${++n}.pdf`;

const site = (answers: { robots?: () => Response; report?: (url: string) => Response } = {}) =>
  vi.fn(async (url: string) =>
    url.endsWith("/robots.txt") ? (answers.robots?.() ?? new Response("", { status: 404 })) : (answers.report?.(url) ?? new Response(REPORT.slice(), { headers: { "content-type": "application/pdf" } })),
  );

describe("reportUrlProblem", () => {
  it("refuses the ASX site, local names and plain http, and allows a company's own site", () => {
    expect(reportUrlProblem("https://announcements.asx.com.au/asxpdf/x.pdf")).toContain("terms forbid");
    expect(reportUrlProblem("https://asx.com.au./x.pdf")).toContain("terms forbid");
    expect(reportUrlProblem("https://localhost/x.pdf")).not.toBeNull();
    expect(reportUrlProblem("http://www.example.com/x.pdf")).not.toBeNull();
    expect(reportUrlProblem("https://notasx.com.au/x.pdf")).toBeNull();
  });
});

describe("findInReport", () => {
  it("gives the page and line of each term, columns kept apart, and what was not found", async () => {
    const result = await findInReport(address(), ["LEASE liabilities", "borrowings"], site());
    expect(result).toMatchObject({
      lastPageWithText: 2,
      found: [{ page: 2, terms: ["LEASE liabilities"], line: "Interest on lease liabilities | 1,234 | (987)" }],
      notFound: ["borrowings"],
    });
  });
});

describe("readReportPages", () => {
  it("reads only the pages asked for and names those without text", async () => {
    const result = await readReportPages(address(), [9, 2, 2], site());
    expect(result.pages).toEqual([{ page: 2, lines: ["2026 | 2025", "Finance costs", "Interest on lease liabilities | 1,234 | (987)"] }]);
    expect(result.withoutText).toEqual([9]);
  });

  it("opens the same report once for a search and a read", async () => {
    const url = address();
    const fetchImpl = site();
    await findInReport(url, ["finance"], fetchImpl);
    await readReportPages(url, [2], fetchImpl);
    expect(fetchImpl.mock.calls.filter(([u]) => u === url)).toHaveLength(1);
  });

  it("does not open a report the site keeps from robots, or whose rules can't be read", async () => {
    const url = address();
    const closed = site({ robots: () => new Response("User-agent: *\nDisallow: /") });
    await expect(readReportPages(url, [1], closed)).rejects.toThrow("robots.txt");
    expect(closed.mock.calls.some(([u]) => u === url)).toBe(false);
    await expect(readReportPages(url, [1], site({ robots: () => new Response("", { status: 503 }) }))).rejects.toThrow("robots.txt");
  });

  it("checks where a redirect leads before following it", async () => {
    const to = (location: string) => site({ report: () => new Response(null, { status: 302, headers: { location } }) });
    await expect(readReportPages(address(), [1], to("https://announcements.asx.com.au/x.pdf"))).rejects.toThrow("terms forbid");
    await expect(readReportPages(address(), [1], to("https://10.0.0.1/x.pdf"))).rejects.toThrow("IP addresses");
    await expect(readReportPages(address(), [1], to("https://www.example.com/round.pdf"))).rejects.toThrow("Too many redirects");
  });

  it("says plainly when the report is missing, blocked, too large, not a PDF or has no such page", async () => {
    await expect(readReportPages(address(), [1], site({ report: () => new Response("", { status: 404 }) }))).rejects.toThrow("not at this address");
    await expect(readReportPages(address(), [1], site({ report: () => new Response("", { status: 403 }) }))).rejects.toThrow("block automated");
    await expect(readReportPages(address(), [1], site({ report: () => new Response("x", { headers: { "content-length": "99999999" } }) }))).rejects.toThrow("larger than 25 MB");
    await expect(readReportPages(address(), [1], site({ report: () => new Response("<html></html>") }))).rejects.toThrow("not a PDF");
    await expect(readReportPages(address(), [7], site())).rejects.toThrow("past the end");
  });
});

describe("quotesMissingFromReport", () => {
  it("finds a quote across columns and line ends of one page, and names one that is not there", async () => {
    expect(await quotesMissingFromReport(address(), ["Finance costs interest on lease liabilities 1,234", "Interest on lease liabilities 1,999"], site())).toEqual(["Interest on lease liabilities 1,999"]);
  });
});
