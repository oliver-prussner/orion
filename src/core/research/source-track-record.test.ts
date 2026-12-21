import { describe, expect, it } from "vitest";
import type { TrackRecordRow } from "@/core/db/repositories/evidence-checks";
import { sourceTrackRecord } from "./source-track-record";

// Made-up publishers.
let n = 0;
const row = (publisher: string, category: string, outcome: TrackRecordRow["outcome"] = null, verdict: TrackRecordRow["verdict"] = null): TrackRecordRow => ({
  claimId: `c${n++}`,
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
});
