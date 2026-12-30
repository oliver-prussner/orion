import { beforeAll, describe, expect, it } from "vitest";
import { financialStatementsRepository } from "@/core/db/repositories/financial-statements";
import { scoreDraftsRepository } from "@/core/db/repositories/score-drafts";
import { statementDraftsRepository } from "@/core/db/repositories/statement-drafts";
import { valuationDraftsRepository } from "@/core/db/repositories/valuation-drafts";
import { dateInTimeZone } from "@/core/finance";
import { loadCompanyEvidence, type CompanyEvidence } from "@/core/research/evidence-gaps-load";
import { loadProposedScores } from "@/core/research/proposed-scores";
import { exampleStatementsFile } from "@/core/statements/fixtures/example-statements";
import { exampleValuationInputs } from "@/core/valuation/example-inputs";
import { createTestDatabase, createUser } from "./test-database";

// Made-up company and proposals.
const ALICE = "00000000-0000-4000-8000-0000000d0841";
const BOB = "00000000-0000-4000-8000-0000000d0842";
// The day of the run: imported accounts are dated when they are stored.
const today = dateInTimeZone(new Date(), "Australia/Sydney");
let db: Awaited<ReturnType<typeof createTestDatabase>>["db"];
let securityId: string;

const gap = (c: CompanyEvidence, kind: "quality" | "opportunity", key: string) => {
  const g = c[kind]!.gaps.find((x) => x.key === key)!;
  return [g.filler, g.waitsOn];
};

beforeAll(async () => {
  const test = await createTestDatabase();
  db = test.db;
  await createUser(test.client, ALICE, "alice-gaps@example.com");
  await createUser(test.client, BOB, "bob-gaps@example.com");
  const sec = await test.client.query<{ id: string }>("insert into securities (exchange_id, ticker, name, type, currency) select id, 'GAP', 'Gap Example Ltd (made-up)', 'stock', 'AUD' from exchanges where code = 'ASX' returning id");
  securityId = sec.rows[0]!.id;
  for (const user of [ALICE, BOB]) {
    for (const [kind, templateId, key] of [["quality", "quality-standard", "governance"], ["opportunity", "opportunity", "catalyst_strength"]] as const) {
      await scoreDraftsRepository(db, user).create({ securityId, kind, templateId, judgements: { [key]: { score: 5, reason: "Made-up." } }, metrics: {}, notes: null, source: "test" });
    }
  }
});

describe("what a score lacks (D-084)", () => {
  it("points ollie at accounts and a valuation already waiting, for their own company only", async () => {
    const before = await loadCompanyEvidence(db, ALICE, securityId, today);
    expect(gap(before, "quality", "current_ratio")).toEqual(["claude_report", undefined]);
    expect(gap(before, "opportunity", "bear_loss")).toEqual(["claude_research", undefined]);

    const accounts = { companyName: "Made-up", periods: ["FY2026"], body: JSON.stringify({ ...exampleStatementsFile(), company: { exchange: "ASX", code: "GAP", name: "Made-up" } }), source: "test" };
    await statementDraftsRepository(db, ALICE).create({ ...accounts, exchange: "ASX", code: "OTHER" });
    expect(gap(await loadCompanyEvidence(db, ALICE, securityId, today), "quality", "current_ratio")).toEqual(["claude_report", undefined]);
    const draft = await statementDraftsRepository(db, ALICE).create({ ...accounts, exchange: "ASX", code: "GAP" });
    await valuationDraftsRepository(db, ALICE).create({ securityId, inputs: exampleValuationInputs, source: "test" });
    const after = await loadCompanyEvidence(db, ALICE, securityId, today);
    expect(gap(after, "quality", "current_ratio")).toEqual(["ollie", "accounts"]);
    expect(gap(after, "opportunity", "bear_loss")).toEqual(["ollie", "valuation"]);
    expect(gap(await loadCompanyEvidence(db, BOB, securityId, today), "quality", "current_ratio")).toEqual(["claude_report", undefined]);

    // What the evidence becomes is what the draft scores rest on, and nothing was stored.
    const proposed = await loadProposedScores(db, ALICE, securityId, today);
    for (const kind of ["quality", "opportunity"] as const) {
      expect(after[kind]!.next.toDecimalPlaces(4).toString()).toBe(proposed[kind]!.coverage.toDecimalPlaces(4).toString());
      expect(after[kind]!.next.greaterThan(before[kind]!.next)).toBe(true);
    }
    expect(await financialStatementsRepository(db).listForSecurity(securityId)).toEqual([]);

    // Decided either way, it no longer waits.
    await statementDraftsRepository(db, ALICE).discard(draft.id);
    expect(gap(await loadCompanyEvidence(db, ALICE, securityId, today), "quality", "current_ratio")).toEqual(["claude_report", undefined]);
  });
});
