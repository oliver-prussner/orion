import { describe, expect, it } from "vitest";
import { correctedVersions, type VersionStamp } from "./corrections";

const v = (versionNumber: number, savedAt: string, over: Partial<VersionStamp> = {}): VersionStamp => ({
  versionId: `${over.securityId ?? "a"}-${over.method ?? "dcf"}-${versionNumber}`,
  securityId: "a",
  method: "dcf",
  versionNumber,
  savedAt: new Date(savedAt),
  ...over,
});

describe("correctedVersions", () => {
  it("marks a version replaced within a week, and only that one", () => {
    expect([...correctedVersions([v(2, "2026-12-24T12:52:00Z"), v(1, "2026-12-24T12:50:00Z")])]).toEqual([["a-dcf-1", 2]]);
  });

  it("counts seven days exactly as a correction and anything later as a new forecast", () => {
    expect(correctedVersions([v(1, "2026-12-01T00:00:00Z"), v(2, "2026-12-08T00:00:00Z")]).size).toBe(1);
    expect(correctedVersions([v(1, "2026-12-01T00:00:00Z"), v(2, "2026-12-08T00:00:01Z")]).size).toBe(0);
  });

  it("follows a run of corrections to the last one", () => {
    const rows = [v(1, "2026-12-01T00:00:00Z"), v(2, "2026-12-02T00:00:00Z"), v(3, "2026-12-03T00:00:00Z"), v(4, "2027-06-01T00:00:00Z")];
    expect([...correctedVersions(rows)]).toEqual([["a-dcf-1", 2], ["a-dcf-2", 3]]);
  });

  it("keeps other securities and other methods apart, and copes with a version listed once per prediction", () => {
    const one = v(1, "2026-12-01T00:00:00Z");
    expect(correctedVersions([one, one, v(2, "2026-12-01T01:00:00Z", { method: "risked_nav" }), v(2, "2026-12-01T01:00:00Z", { securityId: "b" })]).size).toBe(0);
  });
});
