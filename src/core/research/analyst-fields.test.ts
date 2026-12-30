import { describe, expect, it } from "vitest";
import { AnalystFieldsSchema, metricText, upcomingCatalysts } from "./analyst-fields";
import { exampleResearchFile } from "./fixtures/example-report";
import { parseResearchFile } from "./report-file";

// Made-up data only.
const analyst = () => structuredClone(exampleResearchFile().analyst!);

describe("analyst fields (issue #248)", () => {
  it("accept the example and list upcoming catalysts soonest first", () => {
    const a = AnalystFieldsSchema.parse(analyst());
    expect(upcomingCatalysts(a, "2026-12-19").map((c) => c.date)).toEqual(["2027-03-01"]);
    expect(upcomingCatalysts(a, "2027-03-02")).toEqual([]);
  });

  it("need a threshold for falls_below / rises_above and a period for a latest value", () => {
    const a = analyst();
    a.metricsToTrack[0] = { ...a.metricsToTrack[0]!, threshold: undefined };
    a.metricsToTrack[1] = { ...a.metricsToTrack[1]!, latest: "120" };
    const r = AnalystFieldsSchema.safeParse(a);
    expect(r.success ? [] : r.error.issues.map((i) => i.message)).toEqual(["Give the threshold for falls_below or rises_above.", "Say which period the latest value is for."]);
  });

  it("refuse percentages with a % sign and a pre-mortem without warning signs", () => {
    const a = analyst();
    a.ownership.insiderPercent = "8.5%";
    a.preMortem.earlyWarnings = [];
    expect(AnalystFieldsSchema.safeParse(a).success).toBe(false);
  });
});

describe("research file with analyst fields", () => {
  it("imports and checks that cited claims exist", () => {
    const file = exampleResearchFile();
    expect(parseResearchFile(JSON.stringify(file)).ok).toBe(true);
    file.analyst!.incentives.claimRefs = ["C99"];
    const r = parseResearchFile(JSON.stringify(file));
    expect(r.ok ? [] : r.errors).toEqual(["analyst.incentives.claimRefs[0]: The analyst fields cite C99, but no claim has that ref."]);
  });

  it("warns when a format 2 file leaves them out", () => {
    const file = exampleResearchFile();
    delete file.analyst;
    const r = parseResearchFile(JSON.stringify(file));
    expect(r.ok && r.warnings.map((w) => w.message).some((m) => m.startsWith("No analyst fields"))).toBe(true);
  });
});

describe("metricText", () => {
  it.each([
    ["84725", "students", "84,725 students"],
    ["19830671", "shares", "19,830,671 shares"],
    ["87.98", "%", "87.98%"],
    ["-4.3", "%", "\u22124.3%"],
    ["9", "percent, constant dollars", "9%, constant dollars"],
    ["2100", "US$m", "US$2,100m"],
    ["20.8", "US$bn", "US$20.8bn"],
    ["1.7", "US$ billions a year", "US$1.7bn a year"],
    ["15.1", "A$ millions", "A$15.1m"],
    ["0.4", "times", "0.4 times"],
    ["1234.5678", undefined, "1,234.5678"],
  ])("writes %s %s as %s", (value, unit, shown) => {
    expect(metricText(value, unit)).toBe(shown);
  });
});
