import { z } from "zod";
import { loadWeeklyBriefing } from "@/core/briefing/load";
import { aiRunsRepository } from "@/core/db/repositories/ai-runs";
import { companyStatementsRepository } from "@/core/db/repositories/company-statements";
import { journalRepository } from "@/core/db/repositories/journal";
import { pricesRepository } from "@/core/db/repositories/prices";
import { relationshipsRepository, RELATIONSHIP_WORDING } from "@/core/db/repositories/relationships";
import { researchChecklistRepository } from "@/core/db/repositories/research-checklist";
import { researchRepository, type ReportListItem } from "@/core/db/repositories/research";
import { securityMasterRepository, type SecurityRow } from "@/core/db/repositories/securities";
import { valuationsRepository } from "@/core/db/repositories/valuations";
import { watchlistsRepository } from "@/core/db/repositories/watchlists";
import { dateInTimeZone } from "@/core/finance";
import { portfolioSnapshot } from "@/core/portfolio";
import { importResearchFile, ResearchImportError } from "@/core/research/import";
import { MAX_RESEARCH_FILE_BYTES } from "@/core/research/report-file";
import { researchSessionPrompt } from "@/core/research/template";
import { importStatementsFile, MAX_STATEMENTS_FILE_BYTES, statementsSessionPrompt, StatementsImportError } from "@/core/statements";
import { defineTool, ToolInputError, type OrionTool, type ToolContext } from "./types";

/**
 * The tools of the Orion connector (D-031, issue #186). Every tool runs as the
 * signed-in user: repositories filter by `ctx.userId` (CLAUDE.md §4). Figures
 * are returned as exact decimal strings with their currency, never computed by
 * the AI.
 */

const EXCHANGES = ["ASX", "NASDAQ", "NYSE"] as const;

const SecurityRef = z
  .string()
  .trim()
  .min(1)
  .max(24)
  .describe('Ticker, optionally with its exchange: "WA1", "ASX:WA1" or "NASDAQ:MSFT". A bare ticker means ASX.');

const today = (ctx: ToolContext) => dateInTimeZone(ctx.now, "Australia/Sydney");

/** Finds one active listing from "CODE" or "EXCHANGE:CODE". */
export async function resolveSecurity(ctx: ToolContext, ref: string): Promise<SecurityRow & { exchangeCode: string }> {
  const [first, second] = ref.toUpperCase().split(":");
  const exchange = second === undefined ? "ASX" : first!;
  const ticker = (second ?? first ?? "").trim();
  if (!(EXCHANGES as readonly string[]).includes(exchange)) throw new ToolInputError(`Unknown exchange "${exchange}". Use ASX, NASDAQ or NYSE.`);
  const found = (await securityMasterRepository(ctx.db).findActive(exchange, [ticker])).get(ticker);
  if (!found) throw new ToolInputError(`${exchange}:${ticker} is not in Orion. Use search_securities to find the right code.`);
  return { ...found, exchangeCode: exchange };
}

const label = (s: { exchangeCode?: string; exchange?: string; ticker: string }) => `${s.exchangeCode ?? s.exchange}:${s.ticker}`;

const getPortfolio = defineTool({
  name: "get_portfolio",
  title: "Portfolio holdings",
  description:
    "ollie's accounts with each open holding: units, cost base, last stored close, market value, unrealised gain and weight, valued at the latest stored prices. Holdings with no price are listed with a null value, never valued at cost.",
  input: z.object({}),
  readOnly: true,
  async run(ctx) {
    const snapshot = await portfolioSnapshot(ctx.db, ctx.userId, today(ctx));
    return {
      asOf: snapshot.asOf,
      accounts: snapshot.accounts.map((a) => ({
        name: a.account.name,
        broker: a.account.broker,
        baseCurrency: a.account.baseCurrency,
        problem: a.problem,
        summary: a.summary,
        holdings: (a.valuation?.holdings ?? []).map((h) => {
          const security = snapshot.securities.get(h.securityId);
          return {
            security: security ? { ticker: security.ticker, name: security.name, currency: security.currency } : { id: h.securityId },
            units: h.quantity,
            costBase: h.costBase,
            lastClose: h.price,
            marketValue: h.marketValue,
            unrealisedGain: h.unrealisedGain,
            weight: a.weights.find((w) => w.securityId === h.securityId)?.weight ?? null,
          };
        }),
        cash: a.ledger?.cash ?? null,
      })),
    };
  },
});

const searchSecurities = defineTool({
  name: "search_securities",
  title: "Search securities",
  description: "Finds listings in Orion's security master by ticker prefix or part of the name.",
  input: z.object({ query: z.string().trim().min(1).max(100) }),
  readOnly: true,
  async run(ctx, { query }) {
    const rows = await securityMasterRepository(ctx.db).search(query, 20);
    return rows.map((s) => ({ code: label(s), name: s.name, type: s.type, currency: s.currency }));
  },
});

const versionSummary = (v: ReportListItem["versions"][number]) => ({
  versionId: v.id,
  versionNumber: v.versionNumber,
  status: v.status,
  asOf: v.asOf,
  publishedAt: v.publishedAt,
  reviewDueOn: v.reviewDueOn,
  summary: v.summary,
});

const listResearch = defineTool({
  name: "list_research",
  title: "Research reports",
  description: "Every company Orion holds research on, with each version's status (draft or published), date and summary.",
  input: z.object({}),
  readOnly: true,
  async run(ctx) {
    const reports = await researchRepository(ctx.db, ctx.userId).listReports();
    return reports.map((r) => ({ security: label(r.security), name: r.security.name, versions: r.versions.map(versionSummary) }));
  },
});

const getResearch = defineTool({
  name: "get_research",
  title: "Read a research report",
  description:
    "One research version in full: sections, every claim with its evidence category and source (title, publisher, URL, dates). Give a security for its latest published version (or latest draft if none is published), or a versionId.",
  input: z.object({ security: SecurityRef.optional(), versionId: z.uuid().optional() }),
  readOnly: true,
  async run(ctx, { security, versionId }) {
    const repo = researchRepository(ctx.db, ctx.userId);
    let id = versionId;
    if (!id) {
      if (!security) throw new ToolInputError("Give a security or a versionId.");
      const sec = await resolveSecurity(ctx, security);
      const report = (await repo.listReports()).find((r) => r.security.id === sec.id);
      const chosen = report?.versions.find((v) => v.status === "published") ?? report?.versions[0];
      if (!chosen) return { security: label(sec), research: null, note: "Orion has no research on this company yet. Use get_research_instructions to write some." };
      id = chosen.id;
    }
    const view = await repo.getVersion(id);
    if (!view) throw new ToolInputError("That research version was not found.");
    return {
      security: label(view.security),
      name: view.security.name,
      versionId: view.version.id,
      versionNumber: view.version.versionNumber,
      status: view.version.status,
      asOf: view.version.asOf,
      summary: view.version.summary,
      assessment: view.version.assessment,
      link: `${ctx.origin}/research/${view.version.id}`,
      sections: view.sections.map((s) => ({
        title: s.title,
        body: s.body,
        claims: s.claims.map((c) => ({
          ref: c.ref,
          text: c.text,
          category: c.category,
          status: c.status,
          period: c.period,
          excerpt: c.excerpt,
          source: c.source ? { title: c.source.title, publisher: c.source.publisher, url: c.source.url, publishedOn: c.source.publishedOn, retrievedAt: c.source.retrievedAt } : null,
        })),
      })),
    };
  },
});

const getValuations = defineTool({
  name: "get_valuations",
  title: "Valuations",
  description:
    "Saved DCF valuation versions. With a security: every version, newest first, with bear/base/bull value per share, inputs (assumptions) and notes. Without: the latest version for each security. Values come from Orion's tested finance library.",
  input: z.object({ security: SecurityRef.optional() }),
  readOnly: true,
  async run(ctx, { security }) {
    const repo = valuationsRepository(ctx.db, ctx.userId);
    const versions = security ? await repo.listVersions((await resolveSecurity(ctx, security)).id) : await repo.listLatest();
    return versions.map((v) => ({
      security: label(v),
      name: v.securityName,
      versionNumber: v.versionNumber,
      asOf: v.asOf,
      currency: v.currency,
      valuePerShare: { bear: v.lowValuePerShare, base: v.baseValuePerShare, bull: v.highValuePerShare, probabilityWeighted: v.weightedValuePerShare },
      ...(security ? { inputs: v.inputs, outputs: v.outputs } : {}),
      notes: v.notes,
      link: `${ctx.origin}/valuation`,
    }));
  },
});

const getJournal = defineTool({
  name: "get_journal",
  title: "Thesis, decisions and notes",
  description: "For one security: every thesis version (with what would change ollie's mind), the investment decisions log and working notes.",
  input: z.object({ security: SecurityRef }),
  readOnly: true,
  async run(ctx, { security }) {
    const sec = await resolveSecurity(ctx, security);
    const repo = journalRepository(ctx.db, ctx.userId);
    const [theses, decisions, notes] = await Promise.all([repo.thesisHistory(sec.id), repo.decisions(sec.id), repo.notes(sec.id)]);
    return { security: label(sec), name: sec.name, theses, decisions, notes, link: `${ctx.origin}/research/security/${sec.id}` };
  },
});

const listWatchlists = defineTool({
  name: "list_watchlists",
  title: "Watchlists",
  description: "ollie's watchlists with each item: date added, note, entry and target price, and the last stored close.",
  input: z.object({}),
  readOnly: true,
  async run(ctx) {
    const repo = watchlistsRepository(ctx.db, ctx.userId);
    const lists = await repo.listWatchlists();
    const withItems = await Promise.all(lists.map(async (l) => ({ list: l, items: await repo.listItems(l.id) })));
    const ids = [...new Set(withItems.flatMap((w) => w.items.map((i) => i.security.id)))];
    const closes = await pricesRepository(ctx.db).latestCloses(ids, today(ctx));
    return withItems.map(({ list, items }) => ({
      name: list.name,
      description: list.description,
      items: items.map((i) => ({
        security: `${i.exchangeCode}:${i.security.ticker}`,
        name: i.security.name,
        addedOn: i.item.addedOn,
        note: i.item.note,
        entryPrice: i.item.entryPrice,
        targetPrice: i.item.targetPrice,
        priceCurrency: i.item.priceCurrency,
        lastClose: closes.get(i.security.id) ?? null,
      })),
    }));
  },
});

const getResearchInstructions = defineTool({
  name: "get_research_instructions",
  title: "Research instructions",
  description:
    "Orion's research template for one company: the seven sections, evidence rules, ollie's checklist and the JSON Schema of the research file. Follow it, search the web for primary sources, then pass the finished JSON to save_research_draft.",
  input: z.object({
    exchange: z.enum(EXCHANGES),
    code: z.string().trim().toUpperCase().regex(/^[A-Z0-9.\-]{1,10}$/, "A ticker such as WA1"),
    name: z.string().trim().min(1).max(200),
  }),
  readOnly: true,
  async run(ctx, input) {
    const checklist = await researchChecklistRepository(ctx.db, ctx.userId).current();
    return { instructions: researchSessionPrompt({ ...input, asOf: today(ctx) }, checklist) };
  },
});

const saveResearchDraft = defineTool({
  name: "save_research_draft",
  title: "Save research as a draft",
  description:
    "Saves a research file (the JSON described by get_research_instructions) as a draft in Orion. Orion checks it first and returns any problems to fix. Nothing is published: ollie reviews and publishes drafts in Orion.",
  input: z.object({ file: z.string().min(2).describe("The research file as JSON text.") }),
  readOnly: false,
  async run(ctx, { file }) {
    if (new TextEncoder().encode(file).length > MAX_RESEARCH_FILE_BYTES) throw new ToolInputError("The research file is larger than 1 MB.");
    try {
      const result = await importResearchFile(
        { research: researchRepository(ctx.db, ctx.userId), securities: securityMasterRepository(ctx.db), aiRuns: aiRunsRepository(ctx.db, ctx.userId) },
        ctx.userId,
        file,
        "Orion connector",
      );
      return {
        saved: "draft",
        versionId: result.version.id,
        versionNumber: result.version.versionNumber,
        warnings: result.warnings.map((w) => w.message),
        reviewAt: `${ctx.origin}/research/${result.version.id}`,
      };
    } catch (error) {
      if (error instanceof ResearchImportError) throw new ToolInputError(error.message, error.problems);
      throw error;
    }
  },
});

const getStatementsInstructions = defineTool({
  name: "get_statements_instructions",
  title: "Statements instructions",
  description:
    "How to copy one company's income statement, balance sheet and cash flow from its annual report into Orion's statements file: rules, Orion's line codes and the JSON format. For companies Orion has no statements source for, such as ASX listings. Then pass the JSON to save_statements.",
  input: z.object({
    exchange: z.enum(EXCHANGES),
    code: z.string().trim().toUpperCase().regex(/^[A-Z0-9.\-]{1,10}$/, "A ticker such as WA1"),
    name: z.string().trim().min(1).max(200),
  }),
  readOnly: true,
  async run(ctx, input) {
    return { instructions: statementsSessionPrompt({ ...input, asOf: today(ctx) }) };
  },
});

const saveStatements = defineTool({
  name: "save_statements",
  title: "Save financial statements",
  description:
    "Saves a statements file (the JSON described by get_statements_instructions). Orion checks it first (balance sheet balances, subtotals, period lengths) and returns any problems to fix. Saved figures replace earlier ones for the same periods and are used for ratios, valuations and comparisons.",
  input: z.object({ file: z.string().min(2).describe("The statements file as JSON text.") }),
  readOnly: false,
  async run(ctx, { file }) {
    if (new TextEncoder().encode(file).length > MAX_STATEMENTS_FILE_BYTES) throw new ToolInputError(`The statements file is larger than ${MAX_STATEMENTS_FILE_BYTES / 1024} KB.`);
    try {
      const result = await importStatementsFile(
        { securities: securityMasterRepository(ctx.db), companyStatements: companyStatementsRepository(ctx.db, ctx.userId) },
        ctx.userId,
        file,
        "Orion connector",
        ctx.now,
      );
      return {
        saved: result.statementsWritten,
        periods: [...new Set(result.statements.map((s) => s.fiscalPeriod))],
        warnings: result.warnings,
        companyAt: `${ctx.origin}/research/security/${result.securityId}`,
      };
    } catch (error) {
      if (error instanceof StatementsImportError) throw new ToolInputError(error.message, error.problems);
      throw error;
    }
  },
});

const getRelationships = defineTool({
  name: "get_relationships",
  title: "Company links",
  description:
    "ollie's recorded links for one company: competitors, suppliers, customers, themes, commodities or macro series it is exposed to, and directors, each with its evidence category, source and dates (ended links included), plus listed companies related directly or through a shared theme or person.",
  input: z.object({ security: z.string().trim().min(1).max(20).describe('A code such as "WA1" (ASX) or "NASDAQ:AAPL".') }),
  readOnly: true,
  async run(ctx, { security }) {
    const sec = await resolveSecurity(ctx, security);
    const repo = relationshipsRepository(ctx.db, ctx.userId);
    const [links, related] = await Promise.all([repo.forSecurity(sec.id), repo.relatedSecurities(sec.id)]);
    return {
      security: label(sec),
      links: links.map((r) => {
        const fromHere = r.from.id === sec.id;
        const other = fromHere ? r.to : r.from;
        return {
          statement: `${label(sec)} ${fromHere ? RELATIONSHIP_WORDING[r.kind].forward : RELATIONSHIP_WORDING[r.kind].backward} ${other.label}`,
          kind: r.kind,
          other: { kind: other.kind, label: other.label },
          category: r.category,
          source: r.source,
          validFrom: r.validFrom,
          validTo: r.validTo,
          recordedOn: r.recordedAt.toISOString().slice(0, 10),
          note: r.note,
        };
      }),
      related: related.map((r) => ({ security: r.label, via: r.via })),
    };
  },
});

const getWeeklyBriefing = defineTool({
  name: "get_weekly_briefing",
  title: "Weekly briefing",
  description:
    "The last seven days for the companies ollie holds or watches, from Orion's stored data: headlines, theses with a broken pillar or on watch, announcements and filings (material ones first), price moves (every holding, watched ones of 5% or more), research reviews due and the idea pipeline. Start a weekly review here; anything you write from it is a draft for ollie, not advice.",
  input: z.object({}),
  readOnly: true,
  async run(ctx) {
    const b = await loadWeeklyBriefing(ctx.db, ctx.userId, today(ctx));
    return { ...b, link: `${ctx.origin}/briefing` };
  },
});

export const ORION_TOOLS: readonly OrionTool[] = [
  getPortfolio,
  searchSecurities,
  listResearch,
  getResearch,
  getValuations,
  getJournal,
  getRelationships,
  getWeeklyBriefing,
  listWatchlists,
  getResearchInstructions,
  saveResearchDraft,
  getStatementsInstructions,
  saveStatements,
] as unknown as readonly OrionTool[];

