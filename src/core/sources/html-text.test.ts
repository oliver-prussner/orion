import { describe, expect, it } from "vitest";
import { decodeEntities, htmlText } from "./html-text";

const read = (html: string) => htmlText(html, "https://www.example.com/investors/");

describe("htmlText", () => {
  it("gives a line a paragraph and keeps a table's figures beside their labels", () => {
    const page = read(`<html><head><title>Example &amp; Co</title><style>p{}</style></head><body><h1>Results</h1><p>Sales rose <b>12%</b><br>to a record.</p>
      <table><tr><th></th><th>2026</th><th>2025</th></tr><tr><td><p>Net <i>sales</i></p><p>(US$m)</p></td><td>1,234</td><td>&nbsp;</td><td>(987)</td></tr></table>after</body></html>`);
    expect(page.title).toBe("Example & Co");
    expect(page.lines).toEqual(["Results", "Sales rose 12%", "to a record.", "2026 | 2025", "Net sales (US$m) | 1,234 | (987)", "after"]);
  });

  it("leaves out scripts, comments and hidden filing data, and survives broken pages", () => {
    expect(read("<SCRIPT>if (a<b) {}</SCRIPT>one<!-- <p>no</p> -->two<ix:header><ix:hidden>no</ix:hidden></ix:header><p>three</p>").lines).toEqual(["onetwo", "three"]);
    expect(read("<p>profit < 5 and rising</p>").lines).toEqual(["profit < 5 and rising"]);
    expect(read("<p>kept</p><script>never closed").lines).toEqual(["kept"]);
    expect(read("<p>kept</p><a href='x").lines).toEqual(["kept"]);
    // A letter whose lower case is longer must not shift what follows.
    expect(read("<p>İİİİ</p><script>no</script><p>yes</p>").lines).toEqual(["İİİİ", "yes"]);
  });

  it("lists links as full https addresses, once each, with their words", () => {
    const page = read('<p>See the <a class="x" href="/reports/fy26.pdf#p2">FY26 &amp; annual <b>report</b></a>, <a href="https://sec.gov/a?b=1&amp;c=2">10-K</a>, <a href="/reports/fy26.pdf">again</a>, <a href="javascript:x()">no</a>, <a href="mailto:a@example.com">no</a>.</p>');
    expect(page.links).toEqual([
      { text: "FY26 & annual report", url: "https://www.example.com/reports/fy26.pdf" },
      { text: "10-K", url: "https://sec.gov/a?b=1&c=2" },
    ]);
  });

  it("keeps a menu's items apart", () => {
    expect(read('<nav><a href="/a">Results</a><a href="/b">News</a> <a href="/c">Calls</a></nav><p>(<a href="/d">note</a>).</p>').lines).toEqual(["Results News Calls", "(note)."]);
  });

  it("reads character codes and leaves unknown ones alone", () => {
    expect(decodeEntities("Bagsv&aelig;rd, &Aring;rhus, Malm&ouml;, Z&uuml;rich, &Eacute;lys&eacute;e, S&atilde;o, &Scaron;koda, Gro&szlig;")).toBe("Bagsværd, Århus, Malmö, Zürich, Élysée, São, Škoda, Groß");
    expect(decodeEntities("A&#36;5 &#x2013; &euro;3 &bogus; &#0;&#xD800;")).toBe("A$5 – €3 &bogus;   ");
  });
});
