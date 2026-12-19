import { describe, expect, it } from "vitest";
import { shortInterestChange } from "./short-interest";

// Hand-checked cases (made-up percentages).
describe("shortInterestChange", () => {
  it("records a first sighting with materiality from its level", () => {
    expect(shortInterestChange(null, "0.42")).toMatchObject({ materiality: "info", direction: "first", changePoints: null });
    expect(shortInterestChange(null, "5")).toMatchObject({ materiality: "notable" });
    expect(shortInterestChange(null, "12.9213493")).toMatchObject({ materiality: "material" });
  });

  it("ignores moves under 1 point that cross no threshold", () => {
    expect(shortInterestChange("2.10", "2.95")).toBeNull();
    expect(shortInterestChange("7.5", "6.6")).toBeNull();
  });

  it("records a 1-point move as notable, with the change in points", () => {
    const c = shortInterestChange("2.10", "3.10");
    expect(c?.materiality).toBe("notable");
    expect(c?.direction).toBe("up");
    expect(c?.changePoints?.toFixed(2)).toBe("1.00");
  });

  it("treats a 3-point move as material", () => {
    const c = shortInterestChange("6.00", "2.75");
    expect(c?.materiality).toBe("material");
    expect(c?.direction).toBe("down");
    expect(c?.changePoints?.toFixed(2)).toBe("-3.25");
  });

  it("records small moves that cross 5% or 10%", () => {
    // 4.8 -> 5.1: crosses 5%, 0.3 points: notable because it is now at 5% or more.
    expect(shortInterestChange("4.8", "5.1")).toMatchObject({ materiality: "notable", direction: "up" });
    // 5.2 -> 4.9: falls below 5%, 0.3 points: info.
    expect(shortInterestChange("5.2", "4.9")).toMatchObject({ materiality: "info", direction: "down" });
    // 9.9 -> 10.05: crosses 10%: material.
    expect(shortInterestChange("9.9", "10.05")).toMatchObject({ materiality: "material" });
  });

  it("rejects a negative position", () => {
    expect(() => shortInterestChange(null, "-1")).toThrow(RangeError);
  });
});
