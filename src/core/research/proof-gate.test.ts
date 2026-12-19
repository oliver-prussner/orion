import { describe, expect, it } from "vitest";
import { evaluateProofGate, type ProofGateInputs } from "./proof-gate";

const none: ProofGateInputs = {
  tradeDecisions: 0,
  tradeDecisionsWithThesis: 0,
  companiesWithResearchAndValuation: 0,
  eventAlerts: 0,
  alertsRatedWorthReading: 0,
  alertsRatedNotUseful: 0,
  decisionsChangedByOrion: 0,
};
const met: ProofGateInputs = {
  tradeDecisions: 4,
  tradeDecisionsWithThesis: 4,
  companiesWithResearchAndValuation: 5,
  eventAlerts: 12,
  alertsRatedWorthReading: 5,
  alertsRatedNotUseful: 5,
  decisionsChangedByOrion: 1,
};

describe("evaluateProofGate (D-037)", () => {
  it("starts closed with nothing recorded, 90 days before 2027-03-19; alerts not measured", () => {
    const gate = evaluateProofGate(none, "2026-12-19");
    expect(gate.open).toBe(false);
    expect(gate.daysLeft).toBe(90);
    expect(gate.measures.map((m) => m.status)).toEqual(["not_yet", "not_yet", "not_measured", "not_yet"]);
    expect(gate.measures[0]!.progress).toBe("No buys or sells recorded yet");
    expect(gate.measures[2]!.progress).toMatch(/^Not measured yet/);
  });

  it("opens when every measure is met (exactly half of 10 ratings counts)", () => {
    const gate = evaluateProofGate(met, "2027-03-20");
    expect(gate.open).toBe(true);
    expect(gate.daysLeft).toBe(0);
    expect(gate.measures[2]!.progress).toBe("5 of 10 rated worth reading (50%)");
  });

  it("opens without the alert measure while Orion has raised no event alerts", () => {
    const gate = evaluateProofGate({ ...met, eventAlerts: 0, alertsRatedWorthReading: 0, alertsRatedNotUseful: 0 }, "2027-01-01");
    expect(gate.measures[2]!.status).toBe("not_measured");
    expect(gate.open).toBe(true);
  });

  it("counts the alert measure once an event alert exists", () => {
    const gate = evaluateProofGate({ ...met, eventAlerts: 1, alertsRatedWorthReading: 0, alertsRatedNotUseful: 0 }, "2027-01-01");
    expect(gate.measures[2]).toMatchObject({ status: "not_yet", progress: "No event alerts rated yet" });
    expect(gate.open).toBe(false);
  });

  it("needs every buy and sell to have a thesis", () => {
    const gate = evaluateProofGate({ ...met, tradeDecisionsWithThesis: 3 }, "2027-01-01");
    expect(gate.measures[0]).toMatchObject({ progress: "3 of 4", status: "not_yet" });
    expect(gate.open).toBe(false);
  });

  it("does not count alert ratings until there are 10 (9 ratings, all worth reading)", () => {
    const gate = evaluateProofGate({ ...met, alertsRatedWorthReading: 9, alertsRatedNotUseful: 0 }, "2027-01-01");
    expect(gate.measures[2]).toMatchObject({ status: "not_yet", progress: "9 of 9 rated worth reading (100%); 1 more needed before this counts" });
  });

  it("fails alerts below half (4 of 10)", () => {
    expect(evaluateProofGate({ ...met, alertsRatedWorthReading: 4, alertsRatedNotUseful: 6 }, "2027-01-01").measures[2]!.status).toBe("not_yet");
  });

  it("needs 5 companies and one decision changed by Orion", () => {
    const gate = evaluateProofGate({ ...met, companiesWithResearchAndValuation: 4, decisionsChangedByOrion: 0 }, "2027-01-01");
    expect(gate.measures[1]).toMatchObject({ progress: "4 of 5", status: "not_yet" });
    expect(gate.measures[3]!.status).toBe("not_yet");
  });
});
