import { describe, expect, it } from "vitest";
import type { ReportListItem } from "@/core/db/repositories/research";
import { researchOverview } from "./research-overview";

// Made-up securities and research.
type Version = ReportListItem["versions"][number];
const version = (id: string, versionNumber: number, status: "draft" | "published", extra: Partial<Version> = {}): Version => ({
  id,
  versionNumber,
  status,
  asOf: "2026-11-01",
  publishedAt: status === "published" ? new Date("2026-11-02T00:00:00Z") : null,
  reviewDueOn: null,
  summary: `Summary ${id}`,
  createdAt: new Date("2026-11-01T00:00:00Z"),
  ...extra,
});
const report = (ticker: string, versions: Version[]): ReportListItem =>
  ({ report: { id: `r-${ticker}` }, security: { id: `s-${ticker}`, ticker, name: `Test ${ticker}`, exchange: "ASX" }, versions }) as unknown as ReportListItem;

describe("researchOverview", () => {
  const reports = [
    report("AAA", [version("a2", 2, "draft", { asOf: "2026-12-10" }), version("a1", 1, "published", { reviewDueOn: "2026-12-16" })]),
    report("BBB", [version("b1", 1, "published", { publishedAt: new Date("2026-12-01T00:00:00Z"), reviewDueOn: "2027-03-01" })]),
    report("CCC", [version("c1", 1, "draft")]),
    report("DDD", [version("d2", 2, "published", { reviewDueOn: "2026-12-01" }), version("d1", 1, "published", { reviewDueOn: "2026-06-01" })]),
  ];

  it("lists reviews that are due (on the day itself too), drafts, and the latest published version of each report", () => {
    const o = researchOverview(reports, "2026-12-16", ["s-AAA", "s-CCC", "s-ZZZ", "s-CCC"]);
    expect(o.dueForReview.map((e) => e.versionId)).toEqual(["d2", "a1"]); // oldest due date first; d1 is superseded
    expect(o.drafts.map((e) => e.versionId)).toEqual(["a2", "c1"]);
    expect(o.recent.map((e) => e.versionId)).toEqual(["b1", "a1", "d2"]); // newest publication first, then by code
    expect(o.unresearchedHoldings).toEqual(["s-CCC", "s-ZZZ"]); // a draft is not research yet
  });

  it("ignores an older draft once a later version is published", () => {
    const o = researchOverview([report("EEE", [version("e2", 2, "published"), version("e1", 1, "draft")])], "2026-12-16", []);
    expect(o.drafts).toEqual([]);
  });
});
