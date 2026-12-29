import { describe, expect, it } from "vitest";
import { futureDateProblem } from "./future-dates";

describe("futureDateProblem", () => {
  it("accepts today, earlier days and no date", () => {
    expect(futureDateProblem({ asOf: "2026-12-29", priceDate: "2026-12-29" }, "2026-12-29")).toBeNull();
    expect(futureDateProblem({ asOf: "2026-12-01", priceDate: null }, "2026-12-29")).toBeNull();
    expect(futureDateProblem({}, "2026-12-29")).toBeNull();
  });
  it("names the date that has not happened yet", () => {
    expect(futureDateProblem({ asOf: "2026-12-29", priceDate: "2027-12-28" }, "2026-12-29")).toContain("price date, 2027-12-28");
    expect(futureDateProblem({ asOf: "2026-12-30" }, "2026-12-29")).toContain("valuation date, 2026-12-30");
  });
});
