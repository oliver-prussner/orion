import { describe, expect, it, vi } from "vitest";
import { readWebPage } from "./web-page";

let n = 0;
/** A new address each time: the reader keeps the pages it opened last. */
const address = (host = "www.example.com") => `https://${host}/page-${++n}`;
const html = (body: string, type = "text/html; charset=utf-8") => () => new Response(body, { headers: { "content-type": type } });
const site = (page: (url: string) => Response, robots: () => Response = () => new Response("", { status: 404 })) => vi.fn(async (url: string) => (url.endsWith("/robots.txt") ? robots() : page(url)));
const wait = () => vi.fn(async () => {});

describe("readWebPage", () => {
  it("finds terms with the line before them, and names those missing", async () => {
    const url = address();
    const fetchImpl = site(html("<title>Release</title><p>Outlook</p><p>We expect net sales growth of 5–7%.</p>"));
    expect(await readWebPage(url, { find: ["5-7%", "buyback"], fetchImpl })).toEqual({
      url, title: "Release", parts: 1, found: [{ part: 1, terms: ["5-7%"], before: "Outlook", line: "We expect net sales growth of 5–7%." }], notFound: ["buyback"],
    });
  });

  it("finds a table row by its cells, however the term writes the lines between them", async () => {
    const url = address();
    const fetchImpl = site(html("<table><tr><td>Market cap</td><td>120.5</td></tr><tr><td>Net cash</td><td>40.1</td></tr></table>"));
    const r = await readWebPage(url, { find: ["Market cap |", "net cash|40.1", "|", "Debt |"], fetchImpl });
    expect("found" in r && r.found.map((f) => [f.terms, f.line])).toEqual([
      [["Market cap |"], "Market cap | 120.5"],
      [["net cash|40.1"], "Net cash | 40.1"],
    ]);
    expect(r).toMatchObject({ notFound: ["|", "Debt |"] });
  });

  it("splits a long page into parts, opens it once, and says how many parts there are", async () => {
    const url = address();
    const fetchImpl = site(html(Array.from({ length: 60 }, (_, i) => `<p>${i} ${"x".repeat(998)}</p>`).join("")));
    const first = await readWebPage(url, { fetchImpl });
    expect(first).toMatchObject({ part: 1, parts: 3 });
    const third = await readWebPage(url, { part: 3, links: true, fetchImpl });
    expect("text" in third && third.text.endsWith("x")).toBe(true);
    expect(third).toMatchObject({ links: [] });
    await expect(readWebPage(url, { part: 4, fetchImpl })).rejects.toThrow("has 3 parts");
    expect(fetchImpl.mock.calls.filter(([u]) => u === url)).toHaveLength(1);
  });

  it("stays out when the site turns away Orion, Claude or every robot, or forbids re-use", async () => {
    for (const name of ["*", "Orion", "Claude-User"]) {
      const url = address();
      const fetchImpl = site(html("<p>no</p>"), () => new Response(`User-agent: ${name}\nDisallow: /`));
      await expect(readWebPage(url, { fetchImpl })).rejects.toThrow("robots.txt");
      expect(fetchImpl.mock.calls.some(([u]) => u === url)).toBe(false);
    }
    const open = site(html("<p>no</p>"));
    for (const host of ["www.asx.com.au", "cdn-api.markitdigital.com", "www.fnarena.com", "stockanalysis.com", "www.marketindex.com.au", "gloom.sh", "finsee.ai", "web.quartr.com", "www.itiger.com", "ir.listedcompany.com", "www.stocktitan.net", "au.finance.yahoo.com", "finance.yahoo.com", "247wallst.com", "www.tradingview.com", "www.shorted.com.au", "allmind.ai", "dripcalc.com", "www.fool.com.au", "www.fool.com", "grafa.com", "www.stockwirex.com", "www.earningswhispers.com", "www.aol.com", "www.tradingkey.com", "www.chartmill.com", "someone.substack.com", "www.businessnewsaustralia.com", "www.avisonyoung.us", "www.fxcintel.com", "www.insurancejournal.com", "www.claimsjournal.com", "ir.flagstar.com", "www.futureplc.com", "www.investegate.co.uk", "www.investormeetcompany.com", "www.fca.org.uk", "data.fca.org.uk", "www.asktraders.com", "en.globes.co.il", "www.calcalistech.com", "www.calcalist.co.il", "www.jpost.com", "wcsecure.weblink.com.au", "www.nvidia.com", "www.cov.com"]) await expect(readWebPage(address(host), { fetchImpl: open })).rejects.toThrow("terms forbid");
    expect(open).not.toHaveBeenCalled();
  });

  it("stays out of a newsletter that Substack hosts under another address", async () => {
    const url = address("www.a-newsletter.example");
    const fetchImpl = site(html("<p>no</p>"), () => new Response("User-agent: *\nDisallow: /session-attribution-frame\nDisallow: /visited-surface-frame"));
    await expect(readWebPage(url, { fetchImpl })).rejects.toThrow("Substack hosts this site");
    expect(fetchImpl.mock.calls.some(([u]) => u === url)).toBe(false);
  });

  it("gives SEC its contact name, and no other site", async () => {
    const seen: [string, string | null][] = [];
    const fetchImpl = vi.fn(async (url: string, init?: RequestInit) => {
      seen.push([new URL(url).hostname, new Headers(init?.headers).get("user-agent")]);
      return url.includes("/round") ? new Response("<p>ok</p>", { headers: { "content-type": "text/html" } }) : url.endsWith("robots.txt") ? new Response("", { status: 404 }) : new Response(null, { status: 302, headers: { location: "https://www.example.com/round" } });
    });
    await readWebPage(address("www.sec.gov"), { fetchImpl, secUserAgent: "Contact" });
    await readWebPage(address("notsec.gov"), { fetchImpl, secUserAgent: "Contact", wait: wait() });
    expect(seen.filter(([, agent]) => agent === "Contact").map(([host]) => host)).toEqual(["www.sec.gov", "www.sec.gov"]);
  });

  it("asks one site at most once a second", async () => {
    const pause = wait();
    const fetchImpl = site(html("<p>ok</p>"));
    await Promise.all([1, 2, 3].map(() => readWebPage(address(), { fetchImpl, wait: pause })));
    const waits = (pause.mock.calls as unknown as [number][]).map(([ms]) => ms);
    expect(waits).toHaveLength(2);
    expect(Math.max(...waits)).toBeGreaterThan(1_500);
    // A long queue is refused rather than left to run into the connector's time limit.
    const many = await Promise.allSettled(Array.from({ length: 40 }, () => readWebPage(address(), { fetchImpl, wait: pause })));
    expect(many.some((r) => r.status === "rejected" && String(r.reason).includes("Too many pages"))).toBe(true);
  });

  it("says plainly what it cannot read", async () => {
    await expect(readWebPage(address(), { fetchImpl: site(html("%PDF-1.7", "application/octet-stream")) })).rejects.toThrow("read_report_pages");
    await expect(readWebPage(address(), { fetchImpl: site(html("x", "image/png")) })).rejects.toThrow("not a page of text");
    await expect(readWebPage(address(), { fetchImpl: site(html("<div id=app></div><script>go()</script>")) })).rejects.toThrow("built by scripts");
    await expect(readWebPage(address(), { fetchImpl: site(() => new Response("", { status: 403 })) })).rejects.toThrow("block automated");
  });

  it("reads plain text, data files and pages in an older character set", async () => {
    expect(await readWebPage(address(), { fetchImpl: site(html("a,b\n1 <2\n", "text/csv")) })).toMatchObject({ text: "a,b\n1 <2" });
    const old = () => new Response(new Uint8Array([0x3c, 0x70, 0x3e, 0x93, 0x68, 0x69, 0x94]), { headers: { "content-type": "text/html; charset=windows-1252" } });
    expect(await readWebPage(address(), { fetchImpl: site(old) })).toMatchObject({ text: "“hi”" });
  });
});
