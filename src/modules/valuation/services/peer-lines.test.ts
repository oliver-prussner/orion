import { describe, expect, it } from "vitest";
import { parsePeerLines, PeerLinesError, peerLinesText } from "./peer-lines";

describe("parsePeerLines", () => {
  it("reads one peer per line with an optional exchange and a reason", () => {
    expect(parsePeerLines("rio Same commodity\n\n  NYSE:ko - Global drinks peer \nfmg: Iron ore", "ASX")).toEqual([
      { exchange: "ASX", code: "RIO", reason: "Same commodity" },
      { exchange: "NYSE", code: "KO", reason: "Global drinks peer" },
      { exchange: "ASX", code: "FMG", reason: "Iron ore" },
    ]);
  });

  it("defaults to the company's exchange", () => {
    expect(parsePeerLines("PEP Drinks", "NASDAQ")[0]!.exchange).toBe("NASDAQ");
  });

  it("insists on a reason and a known exchange", () => {
    expect(() => parsePeerLines("BHP", "ASX")).toThrow(/Line 1: add why BHP/);
    expect(() => parsePeerLines("LSE:VOD Telco", "ASX")).toThrow(PeerLinesError);
    expect(() => parsePeerLines("!!! nonsense", "ASX")).toThrow(/Line 1/);
  });

  it("round-trips through the text shown for editing", () => {
    const peers = [
      { exchange: "ASX", code: "RIO", reason: "Same commodity" },
      { exchange: "NYSE", code: "KO", reason: "Global peer" },
    ];
    expect(parsePeerLines(peerLinesText(peers, "ASX"), "ASX")).toEqual(peers);
  });
});
