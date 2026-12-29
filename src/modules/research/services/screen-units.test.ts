import { describe, expect, it } from "vitest";
import { toDecimal } from "@/core/finance";
import { storedToTyped, typedToStored } from "./screen-units";

describe("typing a screen's rule", () => {
  it.each([
    ["15", "ratio", "0.15"],
    ["15%", "ratio", "0.15"],
    ["-2.5", "ratio", "-0.025"],
    ["100", "money", "100000000"],
    ["US$1,500m", "money", "US$1,500m"],
    ["$1,500m", "money", "1500000000"],
    ["2x", "multiple", "2"],
    [".5", "multiple", "0.5"],
    ["7", undefined, "7"],
    ["lots", "ratio", "lots"],
  ])("reads %s for a %s as %s", (typed, measure, stored) => {
    expect(typedToStored(typed, measure)).toBe(stored);
  });

  it("shows a stored figure as it was typed", () => {
    expect(storedToTyped(toDecimal("0.15"), "ratio")).toBe("15");
    expect(storedToTyped(toDecimal("100000000"), "money")).toBe("100");
    expect(storedToTyped(toDecimal("2"), "multiple")).toBe("2");
  });
});
