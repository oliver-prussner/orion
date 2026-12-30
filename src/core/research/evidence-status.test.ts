import { describe, expect, it } from "vitest";
import { plainDate } from "@/core/finance";
import { claimCheckSummary, evidenceStatus, matchExcerpts } from "./evidence-status";

const claim = (id: string, sourceId: string | null, evidenceDate: string | null = "2026-11-01") => ({ id, sourceId, excerpt: null, evidenceDate: evidenceDate ? plainDate(evidenceDate) : null });

describe("evidenceStatus", () => {
  it("counts checked claims, unreachable sources and aged evidence", () => {
    const s = evidenceStatus(
      [claim("a", "s1"), claim("b", "s1"), claim("c", "s2", "2026-01-31"), claim("d", null, null)],
      new Map([
        ["a", "checked"],
        ["c", "outdated"],
      ] as const),
      new Map([
        ["s1", "reachable"],
        ["s2", "not_found"],
      ]),
      plainDate("2026-12-19"),
      6,
    );
    expect(s).toMatchObject({ claims: 4, checked: 1, outdated: 1, conflicting: 0, sources: 2, sourcesChecked: 2, sourcesUnreachable: 1, aged: 1 });
    expect(s.summary).toBe("1 of 4 claims checked · 1 outdated · 1 of 2 opened sources could not be reached · 1 claim rests on evidence older than 6 months");
  });

  it("says when no source has been fetched yet", () => {
    expect(evidenceStatus([claim("a", "s1")], new Map(), new Map(), plainDate("2026-12-19"), 6).summary).toBe("0 of 1 claims checked · 1 source not opened yet");
  });
});

describe("matchExcerpts", () => {
  const base = { outcome: "reachable" as const, httpStatus: 200, finalUrl: null, contentType: "text/html", bytesRead: 10, sha256: null, truncated: false, note: "" };
  it("counts excerpts found in a fetched page", () => {
    expect(matchExcerpts({ ...base, text: "Revenue rose 12% to $41m" }, ["revenue rose 12%", "net loss", " "])).toEqual({ found: 1, checked: 2 });
  });
  it("checks nothing when there is no page text (PDF)", () => {
    expect(matchExcerpts({ ...base, text: null }, ["x"])).toEqual({ found: 0, checked: 0 });
  });
});

describe("claimCheckSummary", () => {
  it("is empty when nothing was checked", () => {
    expect(claimCheckSummary([])).toMatchObject({ checked: 0, supportedPercent: null, summary: null });
  });

  it("counts supported over checked, leaves dismissed checks out and rounds down", () => {
    const s = claimCheckSummary([
      { verdict: "supported", status: "accepted" },
      { verdict: "supported", status: "pending" },
      { verdict: "contradicted", status: "pending" },
      { verdict: "not_found", status: "dismissed" },
    ]);
    expect(s).toMatchObject({ checked: 3, supported: 2, contradicted: 1, notFound: 0, waiting: 2, supportedPercent: 66 });
    expect(s.summary).toBe("Claude checked 3 claims against their sources: 2 supported (66%), 1 contradicted · 2 waiting for you.");
  });
});
