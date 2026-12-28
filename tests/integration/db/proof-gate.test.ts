import type { PGlite } from "@electric-sql/pglite";
import { beforeAll, describe, expect, it } from "vitest";
import { plainDate } from "@/core/finance";
import { automationsRepository, type NewAlert } from "@/core/db/repositories/automations";
import { journalRepository } from "@/core/db/repositories/journal";
import { proofGateRepository } from "@/core/db/repositories/proof-gate";
import { researchRepository } from "@/core/db/repositories/research";
import { valuationsRepository } from "@/core/db/repositories/valuations";
import { exampleResearchFile } from "@/core/research/fixtures/example-report";
import { researchParts } from "@/core/research/report-file";
import { exampleValuationInputs } from "@/core/valuation/example-inputs";
import { createTestDatabase, createUser } from "./test-database";

// Made-up securities only.
const ALICE = "00000000-0000-4000-8000-00000000000a";
const BOB = "00000000-0000-4000-8000-00000000000b";
const PERIOD = { start: "2026-12-19", end: "2027-03-19" };

let client: PGlite;
let db: Awaited<ReturnType<typeof createTestDatabase>>["db"];
const secs: string[] = [];

async function publishResearch(userId: string, securityId: string, hashChar: string) {
  const file = exampleResearchFile();
  const v = await researchRepository(db, userId).importVersion({
    securityId,
    fileSha256: hashChar.repeat(64),
    aiRunId: null,
    formatVersion: 1,
    templateVersion: 1,
    asOf: file.asOf,
    summary: file.summary,
    assessment: {},
    producedBy: "test",
    sources: file.sources,
    parts: researchParts(file),
  });
  await researchRepository(db, userId).publish(v.id, {});
  return v.id;
}

async function bearCase(userId: string, securityId: string, status: "draft" | "published", hashChar: string) {
  await client.query(
    `insert into bear_cases (user_id, security_id, version_number, status, format_version, template_version, as_of, summary, arguments, why_the_market_might_be_right, verdict, produced_by, file_sha256, published_at)
     values ($1, $2, 1, $3::bear_case_status, 1, 1, '2026-12-19', 'Made-up bear case.', '[]', 'Made-up.', 'moderate', 'test', $4, case when $3::text = 'published' then now() end)`,
    [userId, securityId, status, hashChar.repeat(64)],
  );
}

const alert = (securityId: string, key: string): NewAlert => ({
  securityId,
  materiality: "notable",
  title: "Test alert",
  reason: "Made-up reason.",
  figures: {},
  evidence: [],
  dedupeKey: key,
});

beforeAll(async () => {
  ({ client, db } = await createTestDatabase());
  await createUser(client, ALICE, "alice@example.com");
  await createUser(client, BOB, "bob@example.com");
  for (const ticker of ["PGA", "PGB", "PGC"]) {
    const r = await client.query<{ id: string }>(
      `insert into securities (exchange_id, ticker, name, type, currency) select id, $1, 'Proof Test Ltd', 'stock', 'AUD' from exchanges where code = 'ASX' returning id`,
      [ticker],
    );
    secs.push(r.rows[0]!.id);
  }
});

describe("proof gate counts", () => {
  it("starts at zero", async () => {
    expect(await proofGateRepository(db, ALICE).counts(PERIOD)).toEqual({
      tradeDecisions: 0,
      tradeDecisionsWithThesis: 0,
      companiesWithResearchAndValuation: 0,
      eventAlerts: 0,
      alertsRatedWorthReading: 0,
      alertsRatedNotUseful: 0,
      decisionsChangedByOrion: 0,
    });
  });

  it("counts decisions, covered companies and rated alerts for one user within the period", async () => {
    const journal = journalRepository(db, ALICE);
    const thesis = await journal.addThesis({ securityId: secs[0]!, statement: "Made-up thesis.", wouldChangeMyMind: "Made-up test." });
    await journal.recordDecision({ securityId: secs[0]!, action: "buy", decidedOn: "2026-12-20", reasons: "r", thesisId: thesis.id });
    await journal.recordDecision({ securityId: secs[1]!, action: "sell", decidedOn: "2027-01-05", reasons: "r", changedByOrion: "The valuation showed little margin of safety." });
    await journal.recordDecision({ securityId: secs[1]!, action: "hold", decidedOn: "2027-01-06", reasons: "r", changedByOrion: "Bear case." });
    await journal.recordDecision({ securityId: secs[0]!, action: "buy", decidedOn: "2026-12-01", reasons: "before the period", thesisId: thesis.id });

    // Covered: research published, a valuation and a published bear case. Any one missing does not count.
    await publishResearch(ALICE, secs[0]!, "1");
    await valuationsRepository(db, ALICE).saveVersion({ securityId: secs[0]!, asOf: plainDate("2026-12-19"), inputs: exampleValuationInputs, dataSnapshot: { source: "test" } });
    await bearCase(ALICE, secs[0]!, "published", "a");
    await publishResearch(ALICE, secs[1]!, "2");
    await valuationsRepository(db, ALICE).saveVersion({ securityId: secs[1]!, asOf: plainDate("2026-12-19"), inputs: exampleValuationInputs, dataSnapshot: { source: "test" } });
    await bearCase(ALICE, secs[1]!, "draft", "b");
    await valuationsRepository(db, ALICE).saveVersion({ securityId: secs[2]!, asOf: plainDate("2026-12-19"), inputs: exampleValuationInputs, dataSnapshot: { source: "test" } });
    await bearCase(ALICE, secs[2]!, "published", "c");

    const repo = automationsRepository(db, ALICE);
    const a = await repo.create({ name: "proof", kind: "price_threshold", securityId: secs[0]!, config: { direction: "above", level: "10" }, schedule: "daily", minMateriality: "notable" });
    const run = await repo.startRun({ automationId: a.id, trigger: "manual", runDate: "2026-12-20" });
    const { alerts } = await repo.finishRun(run!.id, { status: "succeeded", alerts: [alert(secs[0]!, "p1"), alert(secs[0]!, "p2"), alert(secs[0]!, "p3")] }, new Date("2026-12-20T00:00:00Z"));
    await client.query("update alerts set created_at = '2026-12-20T00:00:00Z' where id = any($1::uuid[])", [alerts.map((x) => x.id)]);
    expect(await repo.rateAlert(alerts[0]!.id, "worth_reading")).toBe(true);
    expect(await repo.rateAlert(alerts[1]!.id, "not_useful")).toBe(true);

    const counts = await proofGateRepository(db, ALICE).counts(PERIOD);
    // Price alerts do not count (D-037): only alerts from event-driven automations do.
    expect(counts).toEqual({
      tradeDecisions: 2,
      tradeDecisionsWithThesis: 1,
      companiesWithResearchAndValuation: 1,
      eventAlerts: 0,
      alertsRatedWorthReading: 0,
      alertsRatedNotUseful: 0,
      decisionsChangedByOrion: 2,
    });
    expect((await proofGateRepository(db, BOB).counts(PERIOD)).tradeDecisions).toBe(0);
  });

  it("counts early warnings that come from a filing or news, not the housekeeping ones (D-067)", async () => {
    const repo = automationsRepository(db, BOB);
    const a = await repo.create({ name: "Early warnings", kind: "risk_signals", config: {}, schedule: "daily", minMateriality: "notable" });
    const run = await repo.startRun({ automationId: a.id, trigger: "manual", runDate: "2026-12-20" });
    const raised = ["filing_red_flag", "insider_selling", "review_due", "policy_breach", "results_soon"].map((signal) => ({ ...alert(secs[0]!, signal), figures: { signal } }));
    const { alerts } = await repo.finishRun(run!.id, { status: "succeeded", alerts: raised }, new Date("2026-12-20T00:00:00Z"));
    await client.query("update alerts set created_at = '2026-12-20T00:00:00Z' where id = any($1::uuid[])", [alerts.map((x) => x.id)]);
    for (const x of alerts) await repo.rateAlert(x.id, x.dedupeKey === "insider_selling" ? "not_useful" : "worth_reading");
    expect(await proofGateRepository(db, BOB).counts(PERIOD)).toMatchObject({ eventAlerts: 2, alertsRatedWorthReading: 1, alertsRatedNotUseful: 1 });
  });

  it("rates an alert, marks it read, audits the change and refuses another user's alert", async () => {
    const repo = automationsRepository(db, ALICE);
    const [rated] = (await client.query<{ id: string; rating: string; read_at: string | null; rated_at: string | null }>("select id, rating, read_at, rated_at from alerts where rating = 'worth_reading'")).rows;
    expect(rated!.read_at).not.toBeNull();
    expect(rated!.rated_at).not.toBeNull();
    expect(await repo.rateAlert(rated!.id, "not_useful")).toBe(true);
    const audit = await client.query<{ after: { rating: string } }>("select after from audit_log where entity_type = 'alerts' and entity_id = $1 order by created_at", [rated!.id]);
    expect(audit.rows.map((r) => r.after.rating)).toEqual(["worth_reading", "not_useful"]);
    expect(await automationsRepository(db, BOB).rateAlert(rated!.id, "worth_reading")).toBe(false);
    await expect(client.query("update alerts set rating = 'worth_reading', rated_at = null where id = $1", [rated!.id])).rejects.toThrow();
  });
});
