import { describe, expect, it } from "vitest";
import { coverageTier } from "./coverage";

describe("coverageTier", () => {
  const none = { held: false, watched: false, researched: false, pinned: null };

  it("covers researched or valued companies, monitors held and watched ones, and leaves the rest in the universe", () => {
    expect(coverageTier({ ...none, researched: true, held: true })).toEqual({ tier: "covered", pinned: false, reason: "It has research or a valuation" });
    expect(coverageTier({ ...none, held: true, watched: true })).toEqual({ tier: "monitored", pinned: false, reason: "You own it" });
    expect(coverageTier({ ...none, watched: true })).toEqual({ tier: "monitored", pinned: false, reason: "On your watchlist" });
    expect(coverageTier(none)).toEqual({ tier: "universe", pinned: false, reason: "You don't own or watch it, and it has no research" });
  });

  it("lets a tier set by hand win", () => {
    expect(coverageTier({ ...none, researched: true, pinned: "universe" })).toEqual({ tier: "universe", pinned: true, reason: "You chose this" });
    expect(coverageTier({ ...none, pinned: "covered" })).toMatchObject({ tier: "covered", pinned: true });
  });
});
