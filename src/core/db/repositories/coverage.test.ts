import { describe, expect, it } from "vitest";
import { coverageTier } from "./coverage";

describe("coverageTier", () => {
  const none = { held: false, watched: false, researched: false, pinned: null };

  it("covers researched or valued companies, monitors held and watched ones, and leaves the rest in the universe", () => {
    expect(coverageTier({ ...none, researched: true, held: true })).toEqual({ tier: "covered", pinned: false, reason: "Has research or a valuation" });
    expect(coverageTier({ ...none, held: true, watched: true })).toEqual({ tier: "monitored", pinned: false, reason: "Held" });
    expect(coverageTier({ ...none, watched: true })).toEqual({ tier: "monitored", pinned: false, reason: "On a watchlist" });
    expect(coverageTier(none)).toEqual({ tier: "universe", pinned: false, reason: "Not held, watched or researched" });
  });

  it("lets a tier set by hand win", () => {
    expect(coverageTier({ ...none, researched: true, pinned: "universe" })).toEqual({ tier: "universe", pinned: true, reason: "Set by hand" });
    expect(coverageTier({ ...none, pinned: "covered" })).toMatchObject({ tier: "covered", pinned: true });
  });
});
