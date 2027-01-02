import { describe, expect, it } from "vitest";
import { keptText } from "./promise-words";

describe("keptText", () => {
  it("says how many were kept, and when that is too few to judge by", () => {
    expect(keptText(undefined)).toBeNull();
    expect(keptText({ resolved: 0, delivered: 0, partly: 0 })).toBeNull();
    expect(keptText({ resolved: 1, delivered: 0, partly: 1 })).toBe("Nearly kept the one forecast or promise checked. Too few to judge by");
    expect(keptText({ resolved: 2, delivered: 1, partly: 1 })).toBe("Kept 1 of the 2 forecasts and promises checked, and nearly kept 1. Too few to judge by");
    expect(keptText({ resolved: 4, delivered: 3, partly: 0 })).toBe("Kept 3 of the 4 forecasts and promises checked");
    expect(keptText({ resolved: 9, delivered: 9, partly: 0 })).toBe("Kept all 9 forecasts and promises checked");
  });
});
