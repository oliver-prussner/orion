import { z } from "zod";
import { followedSecurities } from "@/core/briefing/load";
import { credibilityRepository, PromiseError, type ManagementPromise, type PromiseTarget } from "@/core/db/repositories/credibility";
import { securityMasterRepository } from "@/core/db/repositories/securities";
import { credibility, judgeGuidance, plainDate, promiseOverdue, toDecimal, type Decimal, type PlainDate, type PromiseOutcome } from "@/core/finance";
import { ReportReadError, reportUrlProblem } from "@/core/sources/polite-fetch";
import { numberInQuote, quotesNotFound } from "@/core/sources/quotes";
import { companyHref } from "@/lib/company-links";
import { Listing, today } from "./listings";
import { defineTool, ToolInputError, type ToolContext } from "./types";

/** Claude's side of the management credibility ledger (D-192): what was promised, what was delivered, each with a quote Orion finds on the page itself. */

const MAX_PER_CALL = 10;
const DUE_SHOWN = 20;

const Num = z.string().trim().regex(/^-?\d{1,15}(\.\d{1,6})?$/, "A plain number such as 180 or -25.5, without commas or units.");
const Source = {
  quote: z.string().trim().min(12).max(300).describe("The company's own words, copied exactly from the page, holding the number or the date. Orion looks for it on the page and refuses the record when it is not there."),
  url: z.url({ protocol: /^https$/ }).max(1000).describe("The page or PDF the quote is on."),
  where: z.string().trim().min(3).max(120).describe('What the document is, e.g. "FY26 results release".'),
};
const Outcome = z.object({
  ...Source,
  publishedOn: z.iso.date().describe("The day the company reported it."),
  actual: Num.optional().describe("For a guided number: what was reported, in the same unit and on the same basis. Orion judges it."),
  result: z.enum(["delivered", "partly", "missed"]).optional().describe("For a milestone only."),
  note: z.string().trim().max(400).optional().describe("What a reader must know, such as that guidance was cut in between, or that a mine was sold."),
});
type OutcomeInput = z.infer<typeof Outcome>;

const text = (d: Decimal) => d.toString();
const rangeText = (t: PromiseTarget) => `${t.low && t.high ? (t.low.equals(t.high) ? text(t.low) : `${text(t.low)} to ${text(t.high)}`) : t.low ? `at least ${text(t.low)}` : `at most ${text(t.high!)}`} ${t.unit}`;

const view = (p: ManagementPromise, day: PlainDate) => ({
  promiseId: p.id,
  kind: p.kind,
  statement: p.statement,
  guided: p.target ? rangeText(p.target) : null,
  madeOn: p.madeOn,
  dueBy: p.dueBy,
  source: p.sourceDescription,
  url: p.sourceUrl,
  ...(p.outcome ? { outcome: p.outcome, reportedOn: p.resolvedOn, reported: p.actual ? `${text(p.actual)} ${p.target?.unit ?? ""}`.trim() : null, outcomeSource: p.resolutionSource, note: p.resolutionNote } : { outcome: null, periodOver: p.dueBy < day, pastDue: promiseOverdue(p, day) }),
});

export const listManagementPromises = defineTool({
  name: "list_management_promises",
  title: "Does management keep its word?",
  description:
    "What companies' managements guided or promised, and what they delivered. With `security`: every record of that company, the share kept and what is still open. Without: the promises past their date with no outcome yet, which Claude can look up and record with save_management_promises (`pastDue` marks those whose result should be out: a guided number has 90 days after its period), and the companies ollie owns or watches that have no record at all. `kept` needs several outcomes to mean anything: say how many it rests on.",
  input: z.object({ security: Listing.optional() }),
  readOnly: true,
  async run(ctx, { security }) {
    const day = today(ctx);
    const repo = credibilityRepository(ctx.db, ctx.userId);
    if (security) {
      const sec = await find(ctx, security);
      const all = await repo.forSecurity(sec.id);
      const c = credibility(all, day);
      return {
        security,
        kept: c.hitRatePercent ? `${c.hitRatePercent.toFixed(0)}% of ${c.resolved}` : null,
        delivered: c.delivered,
        partly: c.partly,
        missed: c.missed,
        open: c.pending,
        pastDue: c.overdue,
        promises: all.map((p) => view(p, day)),
        link: `${ctx.origin}${companyHref(sec.id, "credibility")}`,
      };
    }
    const [all, followed] = await Promise.all([repo.all(), followedSecurities(ctx.db, ctx.userId, day)]);
    // Every one whose date has passed: the result may be out before it has to be.
    const due = all.filter((p) => p.outcome === null && p.dueBy < day);
    const names = new Map([...(await securityMasterRepository(ctx.db).findByIdsWithExchange([...new Set([...due.map((p) => p.securityId), ...followed.map((s) => s.id)])])).values()].map((s) => [s.id, `${s.exchangeCode}:${s.ticker}`]));
    const recorded = new Set(all.map((p) => p.securityId));
    return {
      pastDue: due.filter((p) => promiseOverdue(p, day)).length,
      lookUp: due.slice(0, DUE_SHOWN).map((p) => ({ security: names.get(p.securityId) ?? "unknown", ...view(p, day) })),
      // An index fund has no management to hold to its word.
      noRecord: followed.filter((s) => !s.fund && !recorded.has(s.id)).map((s) => names.get(s.id) ?? "unknown"),
    };
  },
});

async function find(ctx: ToolContext, listing: string) {
  const [exchange, ticker] = listing.split(":") as [string, string];
  const sec = (await securityMasterRepository(ctx.db).findActive(exchange, [ticker])).get(ticker);
  if (!sec) throw new ToolInputError(`${listing} is not in Orion. Use search_securities to find the right code.`);
  return sec;
}

/** What is wrong with an outcome before its page is opened, and the verdict when nothing is. */
function judged(p: { kind: "guidance" | "milestone"; target: PromiseTarget | null; madeOn: string; dueBy: string }, o: OutcomeInput, day: PlainDate): { problem: string } | { result: PromiseOutcome; actual: Decimal | null } {
  if (o.publishedOn > day) return { problem: "the outcome is dated after today" };
  if (o.publishedOn < p.madeOn) return { problem: "the outcome is dated before the promise" };
  if (p.target) {
    if (o.actual === undefined || o.result) return { problem: "a guided number needs `actual`, and Orion gives the result" };
    if (o.publishedOn < p.dueBy) return { problem: "the period has not ended, so its number is not final" };
    const actual = toDecimal(o.actual);
    if (!numberInQuote(o.quote, actual, p.target.unit)) return { problem: `the outcome's quote does not hold ${o.actual}` };
    return { result: judgeGuidance(p.target, actual)!, actual };
  }
  if (!o.result || o.actual !== undefined) return { problem: "a promise without a guided number needs `result`, not `actual`" };
  if (o.result !== "delivered" && o.publishedOn < p.dueBy) return { problem: "it is not late until its date has passed" };
  return { result: o.result, actual: null };
}

export const saveManagementPromises = defineTool({
  name: "save_management_promises",
  title: "Record what management promised and delivered",
  description:
    `Records guidance and dated milestones a company's management gave, and what came of them, so Orion can show whether it keeps its word. Each needs the company's own words with the page they are on; Orion opens the page and refuses a quote that is not there. Be fair: take one document that gives guidance (usually last year's results or the start-of-year outlook) and record every number and date it commits to, before you look at how any of them ended; then look up every one whose date has passed. Never pick the kept or the broken ones. For a period, use the first guidance given, not a later cut or raise, and mention the change in the outcome's note. Record the company's own guidance only, no analyst's figure, aim or long-term ambition. A guided number: give low and high (the same twice for a single figure, low alone for "at least"), the unit, and whether higher or lower is better; Orion itself judges the reported number: kept when it reached the near end of the range, partly within 5% of it, else missed. The reported number must be on the same basis. Up to ${MAX_PER_CALL} a call, promises with or without \`outcome\`, and \`outcomes\` for promises already recorded. It is recorded at once, shown as found by Claude; ollie can take it back. One already recorded is passed over.`,
  input: z.object({
    promises: z
      .array(
        z.object({
          security: Listing,
          statement: z.string().trim().min(8).max(300).describe('In plain words, e.g. "FY27 gold production of 180,000 to 200,000 ounces".'),
          madeOn: z.iso.date(),
          dueBy: z.iso.date().describe("For a guided number, the last day of the period it is for; for a milestone, the last day it would be on time."),
          ...Source,
          target: z.object({ low: Num.optional(), high: Num.optional(), unit: z.string().trim().min(1).max(40), better: z.enum(["higher", "lower"]) }).optional().describe("The guided number, as printed in the quote. Leave it out for a milestone."),
          outcome: Outcome.optional(),
        }),
      )
      .max(MAX_PER_CALL)
      .default([]),
    outcomes: z.array(Outcome.extend({ promiseId: z.uuid() })).max(MAX_PER_CALL).default([]),
  }),
  readOnly: false,
  async run(ctx, { promises, outcomes }) {
    if (promises.length + outcomes.length === 0) throw new ToolInputError("Give at least one promise or outcome.");
    if (promises.length + outcomes.length > MAX_PER_CALL) throw new ToolInputError(`Give at most ${MAX_PER_CALL} in a call.`);
    const day = today(ctx);
    const repo = credibilityRepository(ctx.db, ctx.userId);
    const problems: string[] = [];
    const quotes = new Map<string, { quote: string; what: string }[]>();
    const toFind = (source: { url: string; quote: string }, what: string) => {
      const refused = reportUrlProblem(source.url);
      if (refused) problems.push(`${what}: ${refused}.`);
      else quotes.set(source.url, [...(quotes.get(source.url) ?? []), { quote: source.quote, what }]);
    };
    const sourceText = (s: { where: string; quote: string }) => `${s.where}: “${s.quote}”`;
    const resolution = (o: OutcomeInput, v: { result: PromiseOutcome; actual: Decimal | null }) => ({ outcome: v.result, resolvedOn: plainDate(o.publishedOn), resolutionSource: sourceText(o), resolutionNote: [o.note, o.url].filter(Boolean).join(" "), actual: v.actual });

    const known = new Map<string, ManagementPromise[]>();
    const add: { input: Parameters<typeof repo.add>[0]; outcome: ReturnType<typeof resolution> | null; label: string }[] = [];
    let already = 0;
    for (const p of promises) {
      const what = `${p.security} "${p.statement.slice(0, 60)}"`;
      const sec = await find(ctx, p.security);
      if (!known.has(sec.id)) known.set(sec.id, await repo.forSecurity(sec.id));
      const target: PromiseTarget | null = p.target ? { low: p.target.low === undefined ? null : toDecimal(p.target.low), high: p.target.high === undefined ? null : toDecimal(p.target.high), unit: p.target.unit, better: p.target.better } : null;
      const wrong = targetProblem(target, p.quote) ?? (p.madeOn > day ? "it is dated after today" : p.dueBy < p.madeOn ? "its date is before the day it was said" : null);
      if (wrong) {
        problems.push(`${what}: ${wrong}.`);
        continue;
      }
      const same = (k: { statement: string; dueBy: string; target: PromiseTarget | null }) =>
        k.dueBy === p.dueBy && (plain(k.statement) === plain(p.statement) || (k.target !== null && target !== null && rangeText(k.target) === rangeText(target) && k.target.better === target.better));
      if (known.get(sec.id)!.some(same) || add.some((a) => a.input.securityId === sec.id && same({ statement: a.input.statement, dueBy: a.input.dueBy, target: a.input.target ?? null }))) {
        already++;
        continue;
      }
      const kind = target ? ("guidance" as const) : ("milestone" as const);
      toFind(p, what);
      let outcome: ReturnType<typeof resolution> | null = null;
      if (p.outcome) {
        const v = judged({ kind, target, madeOn: p.madeOn, dueBy: p.dueBy }, p.outcome, day);
        if ("problem" in v) problems.push(`${what}: ${v.problem}.`);
        else outcome = resolution(p.outcome, v);
        toFind(p.outcome, `${what}, outcome`);
      }
      add.push({ label: what, outcome, input: { securityId: sec.id, kind, statement: p.statement, madeOn: plainDate(p.madeOn), dueBy: plainDate(p.dueBy), sourceDescription: sourceText(p), sourceUrl: p.url, target } });
    }
    const open = outcomes.length > 0 ? new Map((await repo.all()).map((p) => [p.id, p])) : new Map<string, ManagementPromise>();
    const resolve: { id: string; label: string; outcome: ReturnType<typeof resolution> }[] = [];
    for (const o of outcomes) {
      const p = open.get(o.promiseId);
      if (!p || p.outcome !== null || resolve.some((r) => r.id === o.promiseId)) {
        problems.push(`${o.promiseId}: no such open promise. list_management_promises gives the ids.`);
        continue;
      }
      const what = `"${p.statement.slice(0, 60)}", outcome`;
      const v = judged(p, o, day);
      if ("problem" in v) problems.push(`${what}: ${v.problem}.`);
      else resolve.push({ id: p.id, label: p.statement, outcome: resolution(o, v) });
      toFind(o, what);
    }
    if (problems.length > 0) throw new ToolInputError("Nothing was saved.", problems);
    for (const [url, list] of quotes) {
      try {
        const missing = new Set(await quotesNotFound(url, list.map((l) => l.quote), process.env.SEC_USER_AGENT ? { secUserAgent: process.env.SEC_USER_AGENT } : {}));
        for (const l of list) if (missing.has(l.quote)) problems.push(`${l.what}: the quote is not on ${url}. Copy it exactly, from one run of text.`);
      } catch (error) {
        if (!(error instanceof ReportReadError)) throw error;
        problems.push(`${url}: ${error.message}`);
      }
    }
    if (problems.length > 0) throw new ToolInputError("Nothing was saved.", problems);
    const results: { statement: string; result: PromiseOutcome | "open" }[] = [];
    try {
      for (const a of add) {
        const saved = await repo.add(a.input, "claude");
        if (a.outcome) await repo.resolve(saved.id, a.outcome, "claude");
        results.push({ statement: a.input.statement, result: a.outcome?.outcome ?? "open" });
      }
      for (const r of resolve) {
        await repo.resolve(r.id, r.outcome, "claude");
        results.push({ statement: r.label, result: r.outcome.outcome });
      }
    } catch (error) {
      if (error instanceof PromiseError) throw new ToolInputError(error.message);
      throw error;
    }
    return { saved: add.length, outcomes: results.filter((r) => r.result !== "open").length, alreadyRecorded: already, results, nextStep: "Nothing for ollie to accept. Look up the outcome of every saved promise whose date has passed." };
  },
});

const plain = (s: string) => s.toLowerCase().replace(/[^a-z0-9.]+/g, " ").trim();

function targetProblem(target: PromiseTarget | null, quote: string): string | null {
  if (!target) return null;
  const end = target.better === "higher" ? target.low : target.high;
  if (!end) return target.better === "higher" ? "a number where higher is better needs `low`" : "a number where lower is better needs `high`";
  if (target.low && target.high && target.low.greaterThan(target.high)) return "low is above high";
  const absent = [target.low, target.high].filter((d): d is Decimal => d !== null && !numberInQuote(quote, d, target.unit));
  return absent.length > 0 ? `the quote does not hold ${absent.map(text).join(" or ")}` : null;
}
