import { describe, expect, it } from "vitest";
import type { OrionEvent } from "@/core/db/repositories/events";
import type { StoredClose } from "@/core/db/repositories/prices";
import { plainDate, toDecimal } from "@/core/finance";
import type { AttentionItem } from "./attention";
import { buyPrices, todaySentence, weekChanges } from "./today";

// Made-up companies, prices and news.
const TODAY = plainDate("2026-12-29");
const s = (id: string, held = false) => ({ id, code: id.toUpperCase(), name: `${id} Ltd`, held, watched: !held });
const close = (securityId: string, date: string, value: string, currency = "AUD") => ({ securityId, date: plainDate(date), close: toDecimal(value), currency }) as StoredClose;
const event = (id: string, securityId: string, title: string, materiality: "info" | "notable" | "material", on = "2026-12-24", status = "active") =>
  ({ id, source: "manual", title, materiality, occurredOn: plainDate(on), status, url: null, details: {}, securities: [{ id: securityId, ticker: securityId.toUpperCase(), name: `${securityId} Ltd` }] }) as unknown as OrionEvent;

describe("weekChanges", () => {
  it("keeps companies with real news or a move of 5% or more, holdings first", () => {
    const rows = weekChanges(
      [s("aa"), s("bb"), s("cc", true), s("dd"), s("ee", true)],
      [
        close("aa", "2026-12-22", "10"), close("aa", "2026-12-28", "10.5"), // +5%
        close("bb", "2026-12-22", "10"), close("bb", "2026-12-28", "10.4"), // +4%, no news: left out
        close("cc", "2026-12-21", "20"), close("cc", "2026-12-28", "19"), // -5%, held
        close("dd", "2026-12-22", "10"), close("dd", "2026-12-28", "10.1"), // +1% with news
        close("ee", "2026-12-28", "5"), // no close a week ago
      ],
      [event("1", "dd", "Founder sells", "notable"), event("2", "dd", "Class action", "material", "2026-12-23"), event("3", "ee", "Appendix 2A", "info"), event("4", "bb", "Old news", "material", "2026-12-20")],
      TODAY,
    );
    expect(rows.map((r) => [r.ticker, r.move?.toString() ?? null, r.news])).toEqual([
      ["CC", "-0.05", null],
      ["DD", "0.01", { title: "Class action", on: "2026-12-23", more: 1 }],
      ["AA", "0.05", null],
    ]);
  });
});

describe("buyPrices", () => {
  it("puts the closest first and says how far each must fall", () => {
    const rows = buyPrices(
      [s("aa"), s("bb"), s("cc"), s("dd"), s("ee")],
      new Map([
        ["aa", { price: toDecimal("75"), currency: "AUD" }],
        ["bb", { price: toDecimal("90"), currency: "AUD" }],
        ["cc", { price: toDecimal("12"), currency: "AUD" }],
        ["dd", { price: toDecimal("12"), currency: "USD" }],
      ]),
      new Map([close("aa", "2026-12-28", "100"), close("bb", "2026-12-28", "100"), close("cc", "2026-12-28", "10"), close("dd", "2026-12-28", "10"), close("ee", "2026-12-28", "10")].map((c) => [c.securityId, c])),
    );
    // CC is already below; BB must fall 10 of 100; AA 25 of 100. DD is priced in another currency and EE has no buy price.
    expect(rows.map((r) => [r.ticker, r.toFall?.toString() ?? null])).toEqual([["CC", null], ["BB", "0.1"], ["AA", "0.25"]]);
  });
});

describe("todaySentence", () => {
  const item = (tag: AttentionItem["tag"]) => ({ kind: "policy", tag, title: "", detail: "", href: "/" }) as AttentionItem;
  const price = (ticker: string, toFall: string | null) => ({ ticker, toFall: toFall && toDecimal(toFall) }) as never;

  it("counts what asks for ollie, not Orion's own data checks", () => {
    expect(todaySentence([item("Check")], [])).toBe("Nothing needs you today.");
    expect(todaySentence([item("Decide"), item("Read"), item("Check")], [price("AA", "0.1")])).toBe("Two things to look at. No company is at your buy price.");
    expect(todaySentence([item("Fix")], [price("AA", null), price("BB", null)])).toBe("One thing to look at. AA and BB are at or below your buy price.");
    expect(todaySentence([], [price("AA", null)])).toBe("Nothing needs you today. AA is at or below your buy price.");
  });
});
