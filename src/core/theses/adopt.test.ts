import { describe, expect, it } from "vitest";
import { MAX_PILLARS, withDebateKillCriterion } from "./adopt";

const point = { argumentTitle: "Funding gap means heavy dilution", killCriterion: "No binding debt facility signed by 30 June 2027." };
const pillar = (n: number) => ({ title: `Pillar ${n}`, killCriteria: `Kill ${n}`, indicators: [] });

describe("withDebateKillCriterion", () => {
  it("adds a pillar named after the bear point, keeping the existing pillars", () => {
    const result = withDebateKillCriterion([pillar(1)], point);
    expect(result).toEqual({
      ok: true,
      pillars: [pillar(1), { title: "Bear point: Funding gap means heavy dilution", killCriteria: "No binding debt facility signed by 30 June 2027.", indicators: [] }],
    });
    expect(withDebateKillCriterion(null, point).ok).toBe(true);
  });

  it("refuses a duplicate, a full thesis and an empty criterion", () => {
    const added = withDebateKillCriterion([], point);
    if (!added.ok) throw new Error("expected ok");
    expect(withDebateKillCriterion(added.pillars, point)).toEqual({ ok: false, reason: "The current thesis already has this kill criterion." });
    const full = Array.from({ length: MAX_PILLARS }, (_, i) => pillar(i + 1));
    expect(withDebateKillCriterion(full, point)).toMatchObject({ ok: false, reason: expect.stringContaining("6 pillars") });
    expect(withDebateKillCriterion([], { ...point, killCriterion: " " })).toMatchObject({ ok: false });
  });
});
