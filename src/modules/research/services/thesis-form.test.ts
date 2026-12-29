import { describe, expect, it } from "vitest";
import { pillarsFromForm, pillarsToFields } from "./thesis-form";

const form = (fields: Record<string, string>) => new Map(Object.entries(fields));

describe("thesis form pillars (#191)", () => {
  it("reads pillars, converts ratio percentages to fractions and skips empty slots", () => {
    const r = pillarsFromForm(
      form({
        p1_title: "Margins keep expanding",
        p1_kill: "Operating margin falls two years running",
        p1i1_id: "00000000-0000-4000-8000-000000000011",
        p1i1_label: "Operating margin",
        p1i1_kind: "operating_margin",
        p1i1_cmp: "at_least",
        p1i1_threshold: "15",
        p1i2_id: "00000000-0000-4000-8000-000000000012",
        p1i2_label: "New contracts announced",
        p1i2_kind: "manual",
        p2_title: "",
        p3_title: "Balance sheet stays strong",
        p3_kill: "Net debt above 3x EBITDA",
        p3i1_label: "Leverage",
        p3i1_kind: "net_debt_to_ebitda",
        p3i1_cmp: "at_most",
        p3i1_threshold: "3",
      }),
      () => "00000000-0000-4000-8000-000000000031",
    );
    expect("pillars" in r && r.pillars).toEqual([
      {
        title: "Margins keep expanding",
        killCriteria: "Operating margin falls two years running",
        indicators: [
          { key: "00000000-0000-4000-8000-000000000011", kind: "metric", label: "Operating margin", metric: "operating_margin", comparator: "at_least", threshold: "0.15" },
          { key: "00000000-0000-4000-8000-000000000012", kind: "manual", label: "New contracts announced" },
        ],
      },
      { title: "Balance sheet stays strong", killCriteria: "Net debt above 3x EBITDA", indicators: [{ key: "00000000-0000-4000-8000-000000000031", kind: "metric", label: "Leverage", metric: "net_debt_to_ebitda", comparator: "at_most", threshold: "3" }] },
    ]);
  });

  it("gives plain messages for incomplete pillars and indicators", () => {
    expect(pillarsFromForm(form({ p1_title: "A" }))).toEqual({ error: "Reason 1: say what would make you give it up." });
    expect(pillarsFromForm(form({ p2_kill: "x" }))).toEqual({ error: "Reason 2 says when to give it up, but not what the reason is." });
    expect(pillarsFromForm(form({ p1_title: "A", p1_kill: "k", p1i1_kind: "manual" }))).toMatchObject({ error: /short name/ });
    expect(pillarsFromForm(form({ p1_title: "A", p1_kill: "k", p1i1_kind: "roic", p1i1_label: "R", p1i1_cmp: "at_least", p1i1_threshold: "10%" }))).toMatchObject({ error: /percentage/ });
    expect(pillarsFromForm(form({ p1_title: "A", p1_kill: "k", p1i1_kind: "made_up", p1i1_label: "R" }))).toMatchObject({ error: /choose what to watch/ });
    expect(pillarsFromForm(form({}))).toEqual({ pillars: [] });
  });

  it("turns stored pillars back into form values", () => {
    const r = pillarsFromForm(form({ p1_title: "A", p1_kill: "k", p1i1_label: "Margin", p1i1_kind: "net_margin", p1i1_cmp: "at_most", p1i1_threshold: "12.5" }), () => "00000000-0000-4000-8000-0000000000aa");
    const fields = pillarsToFields("pillars" in r ? r.pillars : []);
    expect(fields).toHaveLength(3);
    expect(fields[0]!.indicators[0]).toEqual({ id: "00000000-0000-4000-8000-0000000000aa", label: "Margin", kind: "net_margin", comparator: "at_most", threshold: "12.5" });
    expect(fields[1]!.title).toBe("");
  });

  it("keeps an indicator's id across versions and makes a new one for anything else (D-045)", () => {
    let n = 0;
    const newId = () => `00000000-0000-4000-8000-00000000010${++n}`;
    const kept = pillarsFromForm(form({ p1_title: "A", p1_kill: "k", p1i1_id: "00000000-0000-4000-8000-000000000077", p1i1_label: "Check", p1i1_kind: "manual" }), newId);
    expect("pillars" in kept && kept.pillars[0]!.indicators[0]!.key).toBe("00000000-0000-4000-8000-000000000077");
    const tampered = pillarsFromForm(form({ p1_title: "A", p1_kill: "k", p1i1_id: "p1i1", p1i1_label: "Check", p1i1_kind: "manual" }), newId);
    expect("pillars" in tampered && tampered.pillars[0]!.indicators[0]!.key).toBe("00000000-0000-4000-8000-000000000101");
    const dup = pillarsFromForm(
      form({ p1_title: "A", p1_kill: "k", p1i1_id: "00000000-0000-4000-8000-000000000077", p1i1_label: "X", p1i1_kind: "manual", p1i2_id: "00000000-0000-4000-8000-000000000077", p1i2_label: "Y", p1i2_kind: "manual" }),
      newId,
    );
    expect(dup).toMatchObject({ error: /same id/ });
  });
});
