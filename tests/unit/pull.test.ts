import { describe, expect, it } from "vitest";
import { PULL_ENOUGH, pullGap, pullStart } from "@/app/_shell/pull";

describe("pull to refresh", () => {
  it("opens at half the finger's distance, then stiffens and never passes 96", () => {
    expect(pullGap(-20)).toBe(0);
    expect(pullGap(40)).toBe(20);
    expect(pullGap(2 * PULL_ENOUGH)).toBe(PULL_ENOUGH);
    expect(pullGap(200)).toBeGreaterThan(PULL_ENOUGH);
    expect(pullGap(200)).toBeLessThan(100);
    expect(pullGap(5000)).toBeLessThanOrEqual(96);
  });

  it("leaves sideways and upward movement alone", () => {
    expect(pullStart(2, 3)).toBe("unsure");
    expect(pullStart(2, 12)).toBe("pull");
    expect(pullStart(12, 10)).toBe("other");
    expect(pullStart(0, -12)).toBe("other");
  });
});
