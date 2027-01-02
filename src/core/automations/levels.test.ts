import { describe, expect, it } from "vitest";
import { alertLevel, alertsToPush } from "./levels";

describe("alertLevel", () => {
  it("makes a broken thesis act now", () => {
    expect(alertLevel({ kind: "thesis_broken", materiality: "material", held: false })).toBe("act_now");
  });

  it("makes a material margin-of-safety alert act now and a notable one review today", () => {
    expect(alertLevel({ kind: "margin_of_safety", materiality: "material", held: false })).toBe("act_now");
    expect(alertLevel({ kind: "margin_of_safety", materiality: "notable", held: false })).toBe("review_today");
  });

  it("makes a material raise, takeover or guidance event at a holding act now", () => {
    for (const category of ["capital", "takeover", "guidance"]) {
      expect(alertLevel({ kind: "events", materiality: "material", held: true, event: { kind: "announcement", category } })).toBe("act_now");
    }
  });

  it("makes the same event at a watched company, or another material event at a holding, review today", () => {
    expect(alertLevel({ kind: "events", materiality: "material", held: false, event: { kind: "announcement", category: "capital" } })).toBe("review_today");
    expect(alertLevel({ kind: "events", materiality: "material", held: true, event: { kind: "announcement", category: "results" } })).toBe("review_today");
  });

  it("keeps routine events and macro releases for the record", () => {
    expect(alertLevel({ kind: "events", materiality: "notable", held: true, event: { kind: "announcement", category: "capital" } })).toBe("for_record");
    expect(alertLevel({ kind: "events", materiality: "material", held: false, event: { kind: "macro_release", category: "other" } })).toBe("for_record");
  });

  it("puts price rules and catalysts in the digest and summaries in the briefing", () => {
    expect(alertLevel({ kind: "price_move", materiality: "material", held: true })).toBe("review_today");
    expect(alertLevel({ kind: "price_threshold", materiality: "info", held: true })).toBe("for_record");
    expect(alertLevel({ kind: "catalyst_reminder", materiality: "notable", held: false })).toBe("review_today");
    expect(alertLevel({ kind: "bias_review", materiality: "notable", held: false })).toBe("review_today");
    expect(alertLevel({ kind: "portfolio_summary", materiality: "notable", held: true })).toBe("for_record");
  });

  it("puts risk signals in the digest, small rises in shorts for the record (#251)", () => {
    expect(alertLevel({ kind: "risk_signals", materiality: "notable", held: true, signal: "policy_breach" })).toBe("review_today");
    expect(alertLevel({ kind: "risk_signals", materiality: "notable", held: false, signal: "results_soon" })).toBe("review_today");
    expect(alertLevel({ kind: "risk_signals", materiality: "notable", held: true, signal: "shorts_rising" })).toBe("for_record");
    expect(alertLevel({ kind: "risk_signals", materiality: "material", held: true, signal: "shorts_rising" })).toBe("review_today");
  });

  it("makes a raise, takeover or guidance change at a holding act now, and other big news review today (D-189)", () => {
    const news = (category: string, held: boolean) => alertLevel({ kind: "risk_signals", materiality: "material", held, signal: "big_news", event: { kind: "announcement", category } });
    expect([news("takeover", true), news("capital", true), news("guidance", true)]).toEqual(["act_now", "act_now", "act_now"]);
    expect([news("takeover", false), news("results", true), news("other", true)]).toEqual(["review_today", "review_today", "review_today"]);
  });

  it("makes a company becoming one of Orion's picks act now, held or not", () => {
    expect(alertLevel({ kind: "risk_signals", materiality: "material", held: false, signal: "new_pick" })).toBe("act_now");
  });
});

describe("alertsToPush", () => {
  const a = (id: string, level: "act_now" | "review_today" | "for_record") => ({ id, level });

  it("pushes act-now alerts only, up to the weekly cap", () => {
    const alerts = [a("1", "review_today"), a("2", "act_now"), a("3", "act_now"), a("4", "for_record"), a("5", "act_now"), a("6", "act_now")];
    expect(alertsToPush(alerts, 0).map((x) => x.id)).toEqual(["2", "3", "5"]);
    expect(alertsToPush(alerts, 2).map((x) => x.id)).toEqual(["2"]);
    expect(alertsToPush(alerts, 3)).toEqual([]);
    expect(alertsToPush(alerts, 7)).toEqual([]);
  });
});
