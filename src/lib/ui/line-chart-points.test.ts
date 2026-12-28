import { describe, expect, it } from "vitest";
import { linePoints, nearestIndex } from "./line-chart-points";

describe("linePoints", () => {
  it("puts the highest value near the top and the lowest near the bottom", () => {
    expect(linePoints([10, 8, 12])).toEqual([
      { x: 0, y: 50 },
      { x: 50, y: 94 },
      { x: 100, y: 6 },
    ]);
  });
  it("draws a flat line through the middle", () => {
    expect(linePoints([5, 5]).map((p) => p.y)).toEqual([50, 50]);
  });
});

describe("nearestIndex", () => {
  it("picks the closest point and stays on the chart", () => {
    expect([-0.2, 0, 0.13, 0.12, 1, 1.4].map((x) => nearestIndex(x, 5))).toEqual([0, 0, 1, 0, 4, 4]);
  });
});
