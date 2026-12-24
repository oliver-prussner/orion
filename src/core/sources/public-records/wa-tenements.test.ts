import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { ProviderError } from "@/core/marketdata/errors";
import { companyHolder, fetchTenements, parseTenementsPage, tenementChanges, tenementsUrl, type TenementRecord } from "./wa-tenements";

// A real response recorded by the provider evaluation (part "au-registers", 25 Dec 2026). Holder
// fields that were not companies were blanked in the public log and are blank here.
const fixture = readFileSync(join(__dirname, "fixtures", "wa-tenements-pending-mining-leases.json"), "utf8");
const respond = (status: number, body: string) => async () => new Response(body, { status });

const record = (over: Partial<TenementRecord>): TenementRecord => ({
  tenementId: "M 99/1",
  type: "MINING LEASE",
  status: "live",
  holders: ["EXAMPLE MINING LTD"],
  startedOn: "2025-01-10",
  grantedOn: "2026-12-20",
  endedOn: "2047-12-19",
  deathReason: null,
  extractedOn: "2026-12-24",
  ...over,
});

describe("WA mining tenements", () => {
  it("asks for mining-stage titles granted, applied for or ended since a date", () => {
    const granted = new URL(tenementsUrl({ kind: "granted", since: "2026-12-17" }));
    expect(granted.pathname).toMatch(/\/MapServer\/3\/query$/);
    expect(granted.searchParams.get("where")).toBe(
      "type IN ('MINING LEASE', 'GENERAL PURPOSE LEASE', 'RETENTION LICENCE') AND tenstatus = 'LIVE' AND grantdate >= DATE '2026-12-17' AND grantdate < DATE '2900-01-01'",
    );
    expect(granted.searchParams.get("returnGeometry")).toBe("false");
    expect(new URL(tenementsUrl({ kind: "applied", since: "2026-12-17", offset: 1000 })).searchParams.get("resultOffset")).toBe("1000");
    const dead = new URL(tenementsUrl({ kind: "dead", since: "2026-12-17" }));
    expect(dead.pathname).toMatch(/\/MapServer\/15\/query$/);
    expect(dead.searchParams.get("outFields")).toContain("deathreason");
    expect(() => tenementsUrl({ kind: "granted", since: "17/12/2026" })).toThrow(ProviderError);
  });

  it("reads a recorded page of mining lease applications", () => {
    const page = parseTenementsPage(fixture, "u", "applied");
    expect(page.more).toBe(false);
    expect(page.tenements).toHaveLength(4);
    expect(page.tenements[0]).toEqual({
      tenementId: "M 3801338",
      type: "MINING LEASE",
      status: "pending",
      holders: ["MINING EQUITIES PTY LTD"],
      startedOn: "2026-12-22",
      grantedOn: null,
      endedOn: null,
      deathReason: null,
      extractedOn: "2026-12-24",
    });
    expect(tenementChanges(page.tenements, "2026-12-20").map((c) => [c.kind, c.tenementId, c.on])).toEqual([
      ["mining_lease_applied", "M 7701335", "2026-12-21"],
      ["mining_lease_applied", "M 3801338", "2026-12-22"],
    ]);
  });

  it("keeps company holders only", () => {
    expect(companyHolder("NORTHERN STAR RESOURCES LTD")).toBe("NORTHERN STAR RESOURCES LTD");
    expect(companyHolder(" EXAMPLE NL ")).toBe("EXAMPLE NL");
    expect(companyHolder("SMITH, JOHN")).toBeNull();
    expect(companyHolder("")).toBeNull();
    expect(companyHolder(null)).toBeNull();
  });

  it("turns grants, applications and ended titles into changes, leaving out paperwork and other titles", () => {
    const changes = tenementChanges(
      [
        record({}),
        record({ tenementId: "M 99/2", grantedOn: "2026-11-01" }),
        record({ tenementId: "E 99/3", type: "EXPLORATION LICENCE" }),
        record({ tenementId: "M 99/4", holders: [] }),
        record({ tenementId: "M 99/5", status: "dead", grantedOn: null, endedOn: "2026-12-19", deathReason: "Surrendered" }),
        record({ tenementId: "M 99/6", status: "dead", grantedOn: null, endedOn: "2026-12-19", deathReason: "Amalgamated" }),
        record({ tenementId: "M 99/7", status: "dead", grantedOn: null, endedOn: "2026-12-21", deathReason: null }),
        record({}),
      ],
      "2026-12-17",
    );
    expect(changes.map((c) => [c.kind, c.tenementId, c.lean])).toEqual([
      ["mining_lease_ended", "M 99/5", "negative"],
      ["mining_lease_granted", "M 99/1", "positive"],
      ["mining_lease_ended", "M 99/7", "unknown"],
    ]);
    expect(changes[1]!.title).toBe("mining lease M 99/1 granted to EXAMPLE MINING LTD (WA)");
    expect(changes[0]!.title).toBe("mining lease M 99/5 held by EXAMPLE MINING LTD ended: surrendered (WA)");
  });

  it("reports service errors and bad shapes as provider errors", async () => {
    expect(() => parseTenementsPage('{"error":{"code":400,"message":"Unable to complete operation."}}', "u", "granted")).toThrow(/service error 400/);
    expect(() => parseTenementsPage("<html>", "u", "granted")).toThrow(ProviderError);
    expect(() => parseTenementsPage('{"features":[{"attributes":{"tenid":1}}]}', "u", "granted")).toThrow(ProviderError);
    const page = await fetchTenements({ kind: "applied", since: "2026-12-01" }, respond(200, fixture));
    expect(page.tenements).toHaveLength(4);
    await expect(fetchTenements({ kind: "applied", since: "2026-12-01" }, respond(503, "busy"))).rejects.toBeInstanceOf(ProviderError);
  });
});
