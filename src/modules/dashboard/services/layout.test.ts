import { describe, expect, it } from "vitest";
import { changeLayout, DEFAULT_LAYOUT, isDefaultLayout, readLayout } from "./layout";

const ids = (layout: { id: string; visible: boolean }[]) => layout.map((w) => (w.visible ? w.id : `(${w.id})`));

describe("readLayout", () => {
  it("uses the default when nothing usable is stored", () => {
    expect(readLayout(null)).toEqual(DEFAULT_LAYOUT);
    expect(readLayout({ nope: true })).toEqual(DEFAULT_LAYOUT);
  });

  it("keeps the stored order, drops unknown and repeated widgets, and adds new ones at the end", () => {
    const stored = [
      { id: "research", visible: false },
      { id: "retired-widget", visible: true },
      { id: "portfolio", visible: true },
      { id: "research", visible: true },
    ];
    expect(ids(readLayout(stored))).toEqual(["(research)", "portfolio", "opportunities", "watchlist-moves", "valuation-gaps", "portfolio-rules", "coming-up"]);
  });
});

describe("changeLayout", () => {
  it("moves, hides, shows and resets", () => {
    const moved = changeLayout(DEFAULT_LAYOUT, { op: "up", id: "research" });
    expect(ids(moved)).toEqual(["portfolio", "opportunities", "research", "watchlist-moves", "valuation-gaps", "portfolio-rules", "coming-up"]);
    expect(ids(changeLayout(moved, { op: "down", id: "portfolio" }))).toEqual(["opportunities", "portfolio", "research", "watchlist-moves", "valuation-gaps", "portfolio-rules", "coming-up"]);
    const hidden = changeLayout(moved, { op: "hide", id: "valuation-gaps" });
    expect(ids(hidden)).toEqual(["portfolio", "opportunities", "research", "watchlist-moves", "(valuation-gaps)", "portfolio-rules", "coming-up"]);
    expect(changeLayout(hidden, { op: "show", id: "valuation-gaps" })).toEqual(moved);
    expect(changeLayout(hidden, { op: "reset" })).toEqual(DEFAULT_LAYOUT);
    expect(isDefaultLayout(hidden)).toBe(false);
    expect(isDefaultLayout(changeLayout(hidden, { op: "reset" }))).toBe(true);
  });

  it("leaves the layout alone when moving past either end", () => {
    expect(changeLayout(DEFAULT_LAYOUT, { op: "up", id: "portfolio" })).toEqual(DEFAULT_LAYOUT);
    expect(changeLayout(DEFAULT_LAYOUT, { op: "down", id: "coming-up" })).toEqual(DEFAULT_LAYOUT);
  });
});
