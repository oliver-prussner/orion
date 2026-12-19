import type { PGlite } from "@electric-sql/pglite";
import { beforeAll, describe, expect, it } from "vitest";
import { ORION_TOOLS, runTool, type OrionTool, type ToolContext } from "@/core/ai/tools";
import { auditLogRepository } from "@/core/db/repositories/audit-log";
import { connectorRepository } from "@/core/db/repositories/connector";
import { eventsRepository } from "@/core/db/repositories/events";
import { watchlistsRepository } from "@/core/db/repositories/watchlists";
import { plainDate } from "@/core/finance";
import { relationshipsRepository } from "@/core/db/repositories/relationships";
import { securityMasterRepository } from "@/core/db/repositories/securities";
import { exampleResearchFile } from "@/core/research/fixtures/example-report";
import { exampleStatementsFile } from "@/core/statements/fixtures/example-statements";
import { createTestDatabase, createUser } from "./test-database";

const ALICE = "00000000-0000-4000-8000-00000000000a";
const BOB = "00000000-0000-4000-8000-00000000000b";

let client: PGlite;
let db: Awaited<ReturnType<typeof createTestDatabase>>["db"];

const tool = (name: string): OrionTool => {
  const found = ORION_TOOLS.find((t) => t.name === name);
  if (!found) throw new Error(`no tool ${name}`);
  return found;
};
const ctx = (userId: string): ToolContext => ({ db, userId, origin: "https://orion.example", now: new Date("2026-12-19T01:00:00Z") });
const call = (userId: string, name: string, input: unknown = {}) => runTool(tool(name), ctx(userId), input);

beforeAll(async () => {
  ({ client, db } = await createTestDatabase());
  await createUser(client, ALICE, "alice@example.com");
  await createUser(client, BOB, "bob@example.com");
});

describe("Orion connector tools", () => {
  it("names every tool once and marks only the two saves as writes", () => {
    const names = ORION_TOOLS.map((t) => t.name);
    expect(new Set(names).size).toBe(names.length);
    expect(ORION_TOOLS.filter((t) => !t.readOnly).map((t) => t.name)).toEqual(["save_research_draft", "save_statements"]);
  });

  it("saves a research file as a draft, then reads it back with claims and sources", async () => {
    const saved = await call(ALICE, "save_research_draft", { file: JSON.stringify(exampleResearchFile()) });
    expect(saved.ok).toBe(true);
    if (!saved.ok) return;
    const result = saved.result as { saved: string; versionId: string; reviewAt: string };
    expect(result.saved).toBe("draft");
    expect(result.reviewAt).toBe(`https://orion.example/research/${result.versionId}`);

    const list = await call(ALICE, "list_research");
    expect(list).toMatchObject({ ok: true, result: [{ security: "ASX:EGX", versions: [{ status: "draft", versionNumber: 1 }] }] });

    const bySecurity = await call(ALICE, "get_research", { security: "egx" });
    expect(bySecurity.ok).toBe(true);
    if (!bySecurity.ok) return;
    const view = bySecurity.result as { versionId: string; status: string; sections: { claims: { category: string; source: { url: string } | null }[] }[] };
    expect(view.versionId).toBe(result.versionId);
    expect(view.status).toBe("draft");
    expect(view.sections[0]!.claims[0]).toMatchObject({ category: "company_reported", source: { url: "https://example.com/egx/annual-report-2026.pdf" } });
  });

  it("gives statements instructions and saves a checked statements file", async () => {
    const instructions = await call(ALICE, "get_statements_instructions", { exchange: "ASX", code: "zzx", name: "Example Ltd" });
    expect(instructions).toMatchObject({ ok: true, result: { instructions: expect.stringContaining("Example Ltd (ASX:ZZX)") } });

    const bad = exampleStatementsFile();
    bad.periods[0]!.balanceSheet.find((l) => l.code === "total_assets")!.value = "1";
    const refused = await call(ALICE, "save_statements", { file: JSON.stringify(bad) });
    expect(refused.ok).toBe(false);
    if (!refused.ok) expect(refused.problems).toEqual(expect.arrayContaining([expect.stringContaining("FY2026 balance sheet")]));

    const saved = await call(ALICE, "save_statements", { file: JSON.stringify(exampleStatementsFile()) });
    expect(saved).toMatchObject({ ok: true, result: { saved: 6, periods: ["FY2026", "FY2025"], warnings: [] } });
  });

  it("reads a company's links with their sources and related companies", async () => {
    const statements = await call(ALICE, "save_statements", { file: JSON.stringify(exampleStatementsFile()) });
    expect(statements.ok).toBe(true);
    const found = await securityMasterRepository(db).findActive("ASX", ["ZZX", "EGX"]);
    const id = (ticker: string) => found.get(ticker)!.id;
    const repo = relationshipsRepository(db, ALICE);
    const graphite = await repo.ensureEntity({ kind: "commodity", name: "Graphite" });
    await repo.add({ kind: "exposed_to", from: { securityId: id("EGX") }, to: { entityId: graphite.id }, category: "analytical_inference" });
    await repo.add({ kind: "customer_of", from: { securityId: id("ZZX") }, to: { securityId: id("EGX") }, category: "company_reported", source: { type: "news", title: "Example news", publisher: "Example", url: "https://example.com/news" } });

    const outcome = await call(ALICE, "get_relationships", { security: "EGX" });
    expect(outcome).toMatchObject({
      ok: true,
      result: {
        security: "ASX:EGX",
        links: expect.arrayContaining([
          expect.objectContaining({ statement: "ASX:EGX has as a customer ASX:ZZX", source: expect.objectContaining({ url: "https://example.com/news" }) }),
          expect.objectContaining({ statement: "ASX:EGX is exposed to Graphite", category: "analytical_inference" }),
        ]),
        related: [{ security: "ASX:ZZX", via: "has as a customer" }],
      },
    });
  });

  it("gives the weekly briefing: events on watched companies, and a quiet week for someone with nothing", async () => {
    const quiet = await call(BOB, "get_weekly_briefing");
    expect(quiet).toMatchObject({ ok: true, result: { headlines: ["A quiet week: no broken theses, material events, big moves or reviews due."], link: expect.stringMatching(/\/briefing$/) } });

    const sec = await securityMasterRepository(db).ensure({ exchangeCode: "ASX", ticker: "BRF", name: "BRIEFING EXAMPLE LTD", type: "stock", currency: "AUD" }, ALICE, "test");
    const lists = watchlistsRepository(db, ALICE);
    const list = await lists.createWatchlist({ name: "Briefing" });
    await lists.addItem({ watchlistId: list.id, securityId: sec.id });
    const result = await call(ALICE, "get_weekly_briefing");
    if (!result.ok) throw new Error("briefing failed");
    const day = (result.result as { to: string }).to;
    await eventsRepository(db, ALICE).addManual({ securityIds: [sec.id], kind: "announcement", category: "results", occurredOn: plainDate(day), title: "Quarterly report", materiality: "material", sourceDescription: "Exchange announcements page" });
    const again = await call(ALICE, "get_weekly_briefing");
    expect(again).toMatchObject({ ok: true, result: { events: [expect.objectContaining({ codes: "BRF", title: "Quarterly report", material: true, touchesThesis: false })] } });
  });

  it("refuses a file that does not pass the research checks, saving nothing", async () => {
    const outcome = await call(ALICE, "save_research_draft", { file: '{"format":"nope"}' });
    expect(outcome.ok).toBe(false);
    if (outcome.ok) return;
    expect(outcome.problems.length).toBeGreaterThan(0);
  });

  it("keeps each user's data to themselves", async () => {
    const alice = await call(ALICE, "list_research");
    if (!alice.ok) throw new Error("expected research");
    const versionId = (alice.result as { versions: { versionId: string }[] }[])[0]!.versions[0]!.versionId;
    expect(await call(BOB, "list_research")).toEqual({ ok: true, result: [] });
    expect(await call(BOB, "get_research", { versionId })).toEqual({ ok: false, message: "That research version was not found.", problems: [] });
  });

  it("explains unknown securities and invalid input instead of failing", async () => {
    expect(await call(ALICE, "get_journal", { security: "ASX:NOPE" })).toMatchObject({ ok: false, message: expect.stringContaining("ASX:NOPE is not in Orion") });
    expect(await call(ALICE, "get_journal", { security: "LSE:VOD" })).toMatchObject({ ok: false, message: expect.stringContaining("Unknown exchange") });
    expect(await call(ALICE, "search_securities", { query: "" })).toMatchObject({ ok: false, message: "The input is not valid." });
  });

  it("returns an empty portfolio, search results and research instructions", async () => {
    expect(await call(ALICE, "get_portfolio")).toEqual({ ok: true, result: { asOf: "2026-12-19", accounts: [] } });
    expect(await call(ALICE, "search_securities", { query: "EGX" })).toMatchObject({ ok: true, result: [{ code: "ASX:EGX" }] });
    const instructions = await call(ALICE, "get_research_instructions", { exchange: "ASX", code: "egx", name: "Example Gold" });
    expect(instructions.ok).toBe(true);
    if (instructions.ok) expect((instructions.result as { instructions: string }).instructions).toContain("Research Example Gold (ASX: EGX). The research date is 2026-12-19.");
  });

  it("records connector approvals in the user's audit log", async () => {
    await connectorRepository(db, ALICE).recordConsent({ authorizationId: "auth_123", approved: true, clientName: "Claude" });
    const page = await auditLogRepository(db, ALICE).page({ entityType: "connector_grants", page: 1, pageSize: 10 });
    expect(page.entries).toMatchObject([{ actor: "user", action: "create", entityId: "auth_123", after: { approved: true, client: "Claude" } }]);
  });
});
