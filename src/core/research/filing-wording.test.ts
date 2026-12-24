import { describe, expect, it } from "vitest";
import { changedALot, compareWording, filingWords, MIN_WORDS, yearEarlier } from "./filing-wording";

const repeat = (words: string[], n: number) => Array.from({ length: n }, (_, i) => words[i % words.length]!);

describe("filingWords", () => {
  it("keeps the words and drops markup, scripts, figures and tables of figures", () => {
    const html = `<html><style>p{color:red}</style><ix:header><b>hidden</b></ix:header><p>Our risk&nbsp;factors didn&#8217;t change in 2026 &amp; <b>later</b>.</p>
      <TABLE><tr><td>Revenue</td><td>1,234,567</td></tr></TABLE><table><tr><td>Item 1A. Risk text laid out in a table</td></tr></table><script>var x="secret"</script></html>`;
    expect(filingWords(html)).toEqual("our risk factors didn't change in later item a risk text laid out in a table".split(" "));
  });
  it("copes with an unclosed block and a tag that only starts alike", () => {
    expect(filingWords("<tablet>kept</tablet> before <style>gone")).toEqual(["kept", "before"]);
  });
});

describe("compareWording", () => {
  it("is 1 for the same words and falls as words change", () => {
    const a = repeat(["alpha", "beta"], MIN_WORDS);
    expect(compareWording(a, a)).toMatchObject({ jaccard: 1 });
    expect(compareWording(a, a)!.cosine).toBeCloseTo(1, 10);
    // Equal counts of (alpha, beta) against (alpha, gamma): one of two shared, so 0.5; one shared of three words.
    const c = compareWording(a, repeat(["alpha", "gamma"], MIN_WORDS))!;
    expect(c.cosine).toBeCloseTo(0.5, 10);
    expect(c.jaccard).toBeCloseTo(1 / 3, 10);
  });
  it("does not compare a short document", () => expect(compareWording(["a"], repeat(["a"], MIN_WORDS))).toBeNull());
});

describe("changedALot", () => {
  const change = (cosine: number, jaccard: number) => ({ cosine, jaccard, words: 20000, wordsBefore: 20000 });
  it("needs both measures at or under the form's cut-off", () => {
    expect(changedALot("10-K", change(0.998, 0.85))).toBe(true);
    expect(changedALot("10-K", change(0.9981, 0.6))).toBe(false);
    expect(changedALot("10-K", change(0.99, 0.851))).toBe(false);
    expect(changedALot("10-Q", change(0.995, 0.6))).toBe(false);
    expect(changedALot("10-Q", change(0.98, 0.65))).toBe(true);
  });
});

describe("yearEarlier", () => {
  const f = (form: string, reportDate: string | null) => ({ form, reportDate });
  it("finds the same form a year before, allowing for a 52 or 53 week year", () => {
    const list = [f("10-Q", "2026-06-27"), f("10-Q", "2026-03-28"), f("10-K", "2025-06-28"), f("10-Q", "2025-06-28")];
    expect(yearEarlier(list[0]!, list)).toBe(list[3]);
    expect(yearEarlier(f("10-K", "2026-06-27"), list)).toBe(list[2]);
    expect(yearEarlier(list[1]!, list)).toBeNull();
    expect(yearEarlier(f("10-Q", null), list)).toBeNull();
  });
});
