import { describe, expect, it } from "vitest";
import { debateMatchProblems, outcomeCounts, parseDebateFile } from "./debate-file";
import { bearCaseForDebate, debateSessionPrompt } from "./debate-template";
import { exampleBearCaseFile } from "./fixtures/example-bear-case";
import { exampleDebateFile } from "./fixtures/example-debate";

const parse = (change: (f: ReturnType<typeof exampleDebateFile>) => void = () => {}) => {
  const f = exampleDebateFile();
  change(f);
  return parseDebateFile(JSON.stringify(f));
};

describe("debate file", () => {
  it("accepts the example and warns where the judge or evidence is thin", () => {
    const result = parse();
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.file.rounds.map((r) => r.outcome)).toEqual(["partly_answered", "unanswered"]);
    expect(result.warnings).toEqual([]);
    const easy = parse((f) => {
      f.rounds.forEach((r) => (r.outcome = "answered"));
      f.rounds[1]!.bullRebuttal = { body: "No evidence offered.", claims: [] };
      delete f.rounds[0]!.suggestedKillCriterion;
    });
    expect(easy.ok && easy.warnings).toEqual([
      "The bull rebuttal cites no claims in round 2.",
      "The judge found every point answered. Check the judge was not too easy on the bull side.",
    ]);
    const noKill = parse((f) => delete f.rounds[1]!.suggestedKillCriterion);
    expect(noKill.ok && noKill.warnings).toEqual(["No suggested kill criterion for open point 2."]);
  });

  it("refuses duplicate rounds, reused claim refs, unsourced facts and uncited claims", () => {
    const result = parse((f) => {
      f.rounds[1]!.argument = 1;
      f.rounds[1]!.bullRebuttal.claims[0]!.ref = "C1";
      f.rounds[1]!.bullRebuttal.body = "Demand [C1].";
      delete f.rounds[0]!.bullRebuttal.claims[0]!.sourceRef;
      f.rounds[0]!.bearReply.body = "No markers here.";
    });
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.errors).toEqual(
      expect.arrayContaining([
        expect.stringContaining("Argument 1 has two rounds."),
        expect.stringContaining("Claim C1 is used twice"),
        expect.stringContaining("Claim C1 is company_reported and must cite a source."),
        expect.stringContaining("Round 1 bear reply: claims C2 are never cited in its text."),
      ]),
    );
  });

  it("refuses sources read after the debate date and other file kinds", () => {
    const late = parse((f) => (f.sources[0]!.retrievedOn = "2026-12-19"));
    expect(late.ok || late.errors).toEqual([expect.stringContaining("retrieved after the debate date")]);
    const bear = parseDebateFile(JSON.stringify(exampleBearCaseFile()));
    expect(bear.ok || bear.errors).toEqual([expect.stringContaining("This is a bear case")]);
    expect(parseDebateFile("{").ok).toBe(false);
  });

  it("matches the debate to the bear case version and its arguments", () => {
    const file = exampleDebateFile();
    expect(debateMatchProblems(file, { versionNumber: 1, argumentCount: 2 })).toEqual([]);
    expect(debateMatchProblems(file, { versionNumber: 2, argumentCount: 3 })).toEqual([
      "This debate answers bear case 1, not bear case 2.",
      "No round for bear case argument 3.",
    ]);
    expect(debateMatchProblems(file, { versionNumber: 1, argumentCount: 1 })).toEqual(["The bear case has 1 argument; there is no argument 2."]);
  });

  it("counts outcomes", () => {
    expect(outcomeCounts(exampleDebateFile().rounds)).toEqual({ answered: 0, partly_answered: 1, unanswered: 1 });
  });
});

describe("debate instructions", () => {
  const bear = exampleBearCaseFile();
  const bearCase = { versionNumber: 3, asOf: bear.asOf, summary: bear.summary, verdict: bear.verdict, whyTheMarketMightBeRight: bear.whyTheMarketMightBeRight, arguments: bear.arguments };

  it("numbers the bear arguments from 1 and lists their claims", () => {
    const text = bearCaseForDebate(bearCase);
    expect(text).toContain("Bear case 3, as of 2026-12-17. Verdict: Moderate case against.");
    expect(text).toContain("### Argument 1: Funding gap means heavy dilution (Could end the case for it)");
    expect(text).toContain("### Argument 2: Price assumptions look generous (Major)");
    expect(text).toContain("- [C1] (company_reported) Cash at 30 June 2026 was A$12.0m.");
  });

  it("asks for one round per argument on the right company and date", () => {
    const prompt = debateSessionPrompt({ exchange: "ASX", code: "egx", name: "Example Graphite Ltd (made-up)", asOf: "2026-12-18", bearCase });
    expect(prompt).toContain("Run one round for each of the 2 bear arguments above on Example Graphite Ltd (made-up) (ASX: EGX). The debate date is 2026-12-18.");
    expect(prompt).toContain('"format": "orion-debate"');
    expect(prompt).toContain("Judge");
  });
});
