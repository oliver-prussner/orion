import { describe, expect, it } from "vitest";
import type { TrackRecordRow } from "@/core/db/repositories/evidence-checks";
import { sourceTrackRecord } from "./source-track-record";

// Made-up publishers.
let n = 0;
const row = (publisher: string, category: string, outcome: TrackRecordRow["outcome"] = null, verdict: TrackRecordRow["verdict"] = null): TrackRecordRow => ({
  claimId: `c${n++}`,
  text: `Claim ${n} will come true`,
  securityId: null,
  category,
  publisher,
  outcome,
  verdict,
});

describe("sourceTrackRecord (hand-worked)", () => {
  it("scores forecasts that came true and reviews, per publisher", () => {
    const records = sourceTrackRecord([
      // Example Broker: 4 forecasts resolved (right, right, partly, wrong) -> (2 + 0.5) / 4 = 0.625; one open.
      row("Example Broker", "analyst_consensus", "right"),
      row("example  broker ", "analyst_consensus", "right"),
      row("Example Broker", "external_opinion", "partly"),
      row("Example Broker", "speculation", "wrong"),
      row("Example Broker", "external_opinion"),
      // Example Co: factual claims reviewed 3 times (2 checked, 1 conflicting) -> 2/3; guidance resolved once (too few for a rate).
      row("Example Co", "company_reported", null, "checked"),
      row("Example Co", "company_reported", null, "checked"),
      row("Example Co", "verified_fact", null, "conflicting"),
      row("Example Co", "company_guidance", "wrong"),
      row("  ", "speculation", "right"),
    ]);
    expect(records.map((r) => r.publisher)).toEqual(["Example Broker", "Example Co"]);
    const [broker, co] = records;
    expect(broker!.claims).toBe(5);
    expect(broker!.forecasts).toMatchObject({ open: 1, right: 2, partly: 1, wrong: 1 });
    expect(broker!.forecasts.hitRate!.toString()).toBe("0.625");
    expect(broker!.reviews.reliability).toBeNull();
    expect(co!.forecasts.hitRate).toBeNull();
    expect(co!.reviews.reliability!.toFixed(4)).toBe("0.6667");
    // An outcome on a factual claim does not count as a forecast.
    expect(sourceTrackRecord([row("X", "company_reported", "right")])[0]!.forecasts).toMatchObject({ right: 0, open: 0 });
  });

  it("does not call plain news a forecast, and judges a company by its own checked promises", () => {
    const news = { ...row("Example Wire", "external_opinion"), text: "The shares closed at $10 in May 2026." };
    const ahead = { ...news, text: "Analysts say sales could double." };
    const settled = { ...news, text: "Sales rose.", outcome: "right" as const };
    expect(sourceTrackRecord([news, ahead, settled])[0]).toMatchObject({ claims: 3, forecasts: { open: 1, right: 1 } });
    // Example Co: kept 2, missed 1, one nearly kept -> 2.5 / 4; a company nobody cited still shows.
    const promises = (["delivered", "delivered", "missed", "partly"] as const).map((outcome) => ({ publisher: "EXAMPLE Co", outcome }));
    const [co, other] = sourceTrackRecord([row("Example Co", "company_reported")], [...promises, { publisher: "Other Co", outcome: "delivered" }]);
    expect(co).toMatchObject({ publisher: "Example Co", claims: 1, forecasts: { open: 0, right: 2, partly: 1, wrong: 1 } });
    expect(co!.forecasts.hitRate!.toString()).toBe("0.625");
    expect(other).toMatchObject({ publisher: "Other Co", claims: 0, forecasts: { right: 1, hitRate: null } });
  });

  it("treats copies of one publisher's documents as that publisher", () => {
    const names = ["Example Co", "Example Co (ASX release, via EQS)", "Example Co, SEC EDGAR", "News Wire X", "NewsWireX"];
    expect(sourceTrackRecord(names.map((p) => row(p, "company_reported"))).map((r) => [r.publisher, r.claims])).toEqual([["Example Co", 3], ["News Wire X", 2]]);
  });

  it("counts a claim repeated in a later version once, keeping the answer recorded on the older copy", () => {
    const first = { ...row("Example Broker", "external_opinion", "right", "checked"), text: "Sales will rise 10%." };
    const again = { ...first, claimId: "later", text: "Sales  will rise 10%.", outcome: null, verdict: null };
    const [r] = sourceTrackRecord([first, again, { ...again, securityId: "another company" }]);
    expect(r).toMatchObject({ claims: 2, forecasts: { right: 1, open: 1 }, reviews: { checked: 1 } });
  });
});
