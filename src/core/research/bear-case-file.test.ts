import { describe, expect, it } from "vitest";
import { parseOutput } from "@/core/ai/gateway";
import { parseBearCaseFile } from "./bear-case-file";
import { bearCasePrompt, bearCaseSessionPrompt } from "./bear-case-template";
import { exampleBearCaseFile } from "./fixtures/example-bear-case";
import { exampleResearchFile } from "./fixtures/example-report";

const parse = (f: object) => parseBearCaseFile(JSON.stringify(f));

describe("bear case file", () => {
  it("accepts the example and warns about speculation and a judgement-heavy file", () => {
    const r = parse(exampleBearCaseFile());
    expect(r.ok).toBe(true);
    if (r.ok) expect(r.warnings).toEqual([expect.stringMatching(/1 claim is speculation/), expect.stringMatching(/^2 of 3 claims are assumptions, inference or speculation, and only 1 cite a source/)]);
  });

  it("applies the format 2 evidence rules, and only warns for format 1", () => {
    const f = exampleBearCaseFile();
    f.arguments[0]!.claims[0] = { ...f.arguments[0]!.claims[0]!, excerpt: undefined, period: "June 2026" };
    const r = parse(f);
    expect(r.ok).toBe(false);
    if (!r.ok) {
      expect(r.errors).toContainEqual(expect.stringMatching(/claims\[0\]\.excerpt: Claim C1 is company_reported and must quote/));
      expect(r.errors).toContainEqual(expect.stringMatching(/claims\[0\]\.period: Claim C1 period "June 2026" is not a period/));
    }
    const old = parse({ ...f, formatVersion: 1 });
    expect(old.ok).toBe(true);
    if (old.ok) expect(old.warnings[0]).toMatch(/^This file uses format 1/);
  });

  it("needs factual claims to cite a listed source", () => {
    const f = exampleBearCaseFile();
    f.arguments[0]!.claims[0] = { ...f.arguments[0]!.claims[0]!, sourceRef: undefined };
    const r = parse(f);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.errors.join(" ")).toMatch(/C1 is company_reported and must cite a source/);
    const g = exampleBearCaseFile();
    g.arguments[0]!.claims[0] = { ...g.arguments[0]!.claims[0]!, sourceRef: "S9" };
    expect(parse(g).ok).toBe(false);
  });

  it("needs every claim cited in its own argument and refs unique", () => {
    const f = exampleBearCaseFile();
    f.arguments[1]!.body = "No markers here.";
    const r = parse(f);
    expect(!r.ok && r.errors.some((e) => /claims C3 are never cited/.test(e))).toBe(true);
    const g = exampleBearCaseFile();
    g.arguments[1]!.claims[0]!.ref = "C1";
    g.arguments[1]!.body = "Cites [C1].";
    expect(!parse(g).ok).toBe(true);
  });

  it("refuses a research file with a clear message, and bad JSON", () => {
    const r = parse(exampleResearchFile());
    expect(!r.ok && r.errors[0]).toMatch(/This is a research file, not a bear case/);
    expect(parseBearCaseFile("{").ok).toBe(false);
  });

  it("builds instructions that name the company and say not to use the research, and parses as the prompt's output", () => {
    const prompt = bearCaseSessionPrompt({ exchange: "ASX", code: "egx", name: "Example Graphite", asOf: "2026-12-19" });
    expect(prompt).toContain("ASX: EGX");
    expect(prompt).toContain("you have not seen their reasons");
    expect(parseOutput(bearCasePrompt, JSON.stringify(exampleBearCaseFile())).verdict).toBe("moderate");
  });
});
