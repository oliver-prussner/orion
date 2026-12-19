import { describe, expect, it } from "vitest";
import { evaluateProofGate, type ProofGateInputs } from "./proof-gate";

const none: ProofGateInputs = {
  tradeDecisions: 0,
  tradeDecisionsWithThesis: 0,
  companiesWithResearchAndValuation: 0,
  alertsRatedWorthReading: 0,
  alertsRatedNotUseful: 0,
  decisionsChangedByOrion: 0,
};
const met: ProofGateInputs = {
  tradeDecisions: 4,
  tradeDecisionsWithThesis: 4,
  companiesWithResearchAndValuation: 10,
  alertsRatedWorthReading: 10,
  alertsRatedNotUseful: 10,
  decisionsChangedByOrion: 1,
};

describe("evaluateProofGate", () => {
  it("starts closed with nothing recorded, 90 days before 2027-03-19", () => {
    const gate = evaluateProofGate(none, "2026-12-19");
    expect(gate.open).toBe(false);
    expect(gate.daysLeft).toBe(90);
    expect(gate.measures.map((m) => m.status)).toEqual(["not_yet", "not_yet", "not_yet", "not_yet"]);
    expect(gate.measures[0]!.progress).toBe("No buys or sells recorded yet");
  });

  it("opens when every measure is met (exactly half of 20 ratings counts)", () => {
    const gate = evaluateProofGate(met, "2027-03-20");
    expect(gate.open).toBe(true);
    expect(gate.daysLeft).toBe(0);
    expect(gate.measures[2]!.progress).toBe("10 of 20 rated worth reading (50%)");
  });

  it("needs every buy and sell to have a thesis", () => {
    const gate = evaluateProofGate({ ...met, tradeDecisionsWithThesis: 3 }, "2027-01-01");
    expect(gate.measures[0]).toMatchObject({ progress: "3 of 4", status: "not_yet" });
    expect(gate.open).toBe(false);
  });

  it("does not count alert ratings until there are 20 (19 ratings, all worth reading)", () => {
    const gate = evaluateProofGate({ ...met, alertsRatedWorthReading: 19, alertsRatedNotUseful: 0 }, "2027-01-01");
    expect(gate.measures[2]).toMatchObject({ status: "not_yet", progress: "19 of 19 rated worth reading (100%); 1 more needed before this counts" });
  });

  it("fails alerts below half (9 of 20)", () => {
    expect(evaluateProofGate({ ...met, alertsRatedWorthReading: 9, alertsRatedNotUseful: 11 }, "2027-01-01").measures[2]!.status).toBe("not_yet");
  });

  it("needs 10 companies and one decision changed by Orion", () => {
    const gate = evaluateProofGate({ ...met, companiesWithResearchAndValuation: 9, decisionsChangedByOrion: 0 }, "2027-01-01");
    expect(gate.measures[1]).toMatchObject({ progress: "9 of 10", status: "not_yet" });
    expect(gate.measures[3]!.status).toBe("not_yet");
  });
});
