import { describe, expect, it } from "vitest";
import { returnMarks } from "./return-scale";

describe("returnMarks", () => {
  it("puts every row on one scale", () => {
    // Line runs from -0.5 to +0.5, so zero is at 50.
    const [a, b] = returnMarks([{ expected: 0.5, downside: 0.5 }, { expected: 0.25, downside: null }], 0.1);
    expect(a).toEqual({ zero: 50, fall: { left: 0, width: 50 }, expected: { left: 50, width: 50 }, required: 60 });
    expect(b).toMatchObject({ fall: null, expected: { left: 50, width: 25 } });
  });
  it("draws a negative expected return to the left of zero", () => {
    expect(returnMarks([{ expected: -0.25, downside: 0.5 }], 0.5)[0]!.expected).toEqual({ left: 25, width: 25 });
  });
  it("draws no fall when the price is already below the bad case", () => {
    expect(returnMarks([{ expected: 0.2, downside: -0.1 }], null)[0]).toMatchObject({ zero: 0, fall: null, required: null });
  });
  it("copes with nothing to draw", () => {
    expect(returnMarks([], null)).toEqual([]);
    expect(returnMarks([{ expected: 0, downside: null }], null)[0]!.expected.width).toBe(0);
  });
});
