import { describe, expect, it } from "vitest";
import { DAILY_JOBS } from "./registry";

describe("DAILY_JOBS", () => {
  it("looks for new companies before prices and statements, so a company found has both the same morning", () => {
    const at = (type: string) => DAILY_JOBS.findIndex((j) => j.type === type);
    const order = ["sync-universe", "rank-universe", "sync-prices", "sync-statements"].map(at);
    expect(order.every((i) => i >= 0)).toBe(true);
    expect(order).toEqual([...order].sort((a, b) => a - b));
  });
});
