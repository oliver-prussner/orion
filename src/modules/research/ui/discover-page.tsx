import Link from "next/link";
import { NOT_A_COMPANY_LABELS } from "@/core/research/not-a-company";
import { connection } from "next/server";
import { Suspense } from "react";
import { ideasRepository, type IdeaSignal, type IdeaStep } from "@/core/db/repositories/ideas";
import { securityMasterRepository } from "@/core/db/repositories/securities";
import { relationshipsRepository } from "@/core/db/repositories/relationships";
import { dateInTimeZone, type Decimal } from "@/core/finance";
import { COVERAGE_TIERS, MAX_SCREEN_CRITERIA, parseCriterion, ScreenError, type CoverageTier, type ScreenCriterion, type ScreenResult, type ScreenValue } from "@/core/research/discovery";
import { discoveryEvidenceLine, type DiscoveryEvidence } from "@/core/research/discovery-evidence";
import { IDEA_STAGE_LABELS, IDEA_STAGES, type IdeaStage } from "@/core/research/ideas";
import { themeMembers, type ThemeSummary } from "@/core/research/themes";
import { loadSignalTrackRecord } from "@/core/research/signal-outlooks";
import { loadFoundEvidence } from "../services/found-evidence";
import { loadDiscovery, SCREEN_FIELDS, type DiscoveryEntry, type ScreenField } from "../services/discovery";
import { requireUserDb } from "@/core/auth/require-user-db";
import { SignalBacktest, SignalRecord, SignalReviews } from "./signal-outlook";

type SearchParams = Promise<Record<string, string | string[] | undefined>>;
const all = (v: string | string[] | undefined) => (v === undefined ? [] : Array.isArray(v) ? v : [v]);
const FORM_ROWS = 3;
const LIST_LIMIT = 200;

/** Discovery (issue #203): coverage tiers and transparent screens over the securities Orion knows. */
export function DiscoverPage({ searchParams }: { searchParams: SearchParams }) {
  return (
    <section className="mx-auto max-w-6xl px-6 py-10">
      <p className="text-sm">
        <Link href="/research" className="underline">
          Research
        </Link>
      </p>
      <h1 className="mt-2 text-2xl font-semibold tracking-tight">Discover</h1>
      <p className="mt-2 max-w-3xl text-muted">
        Every security Orion knows, by how closely you follow it, and screens where every criterion and every value is shown. There is no hidden score: a company passes when it meets every
        criterion you set. Ratios come from stored annual statements, so companies without them show why.
      </p>
      <p className="mt-2 text-sm">
        <Link href="/research/discover/market" className="underline">
          US market scan
        </Link>
        : the same kind of screen over every company that files with the SEC.
      </p>
      <Suspense fallback={<p className="mt-8 text-sm text-muted">Loading…</p>}>
        <DiscoverContent searchParams={searchParams} />
      </Suspense>
    </section>
  );
}

function fieldOf(code: string): ScreenField | undefined {
  return SCREEN_FIELDS.find((f) => f.code === code);
}

function show(value: ScreenValue, field: ScreenField | undefined): string {
  if (value.value === null) return value.reason;
  return format(value.value, field);
}

function format(d: Decimal, field: ScreenField | undefined): string {
  if (field?.measure === "ratio") return `${d.times(100).toFixed(1)}%`;
  if (field?.measure === "multiple") return `${d.toFixed(2)}x`;
  return d.toFixed(0);
}

async function DiscoverContent({ searchParams }: { searchParams: SearchParams }) {
  await connection();
  const ctx = await requireUserDb();
  if (!ctx.ok) return <p className="mt-8 text-sm text-muted">{ctx.message}</p>;
  const { db, user } = ctx;
  const params = await searchParams;
  const tier = all(params.tier)[0] as CoverageTier | undefined;
  const newSectorsOnly = all(params.newSectors)[0] === "1";
  const fields = all(params.field);
  const operators = all(params.op);
  const thresholds = all(params.min);
  const criteria: ScreenCriterion[] = [];
  const problems: string[] = [];
  for (let i = 0; i < Math.min(fields.length, MAX_SCREEN_CRITERIA); i++) {
    const field = fields[i]!;
    const threshold = (thresholds[i] ?? "").trim();
    if (!field || threshold === "") continue;
    try {
      const c = parseCriterion(`${field}:${operators[i] ?? "at_least"}:${threshold}`);
      if (!fieldOf(c.field)) throw new ScreenError(`Unknown field "${c.field}".`);
      criteria.push(c);
    } catch (e) {
      problems.push(e instanceof ScreenError ? e.message : "That criterion could not be read.");
    }
  }

  const today = dateInTimeZone(new Date(), "Australia/Sydney");
  const relationships = relationshipsRepository(db, user.id);
  const ideasRepo = ideasRepository(db, user.id);
  const [discovery, ideas, themeRows, signals, signalRecord] = await Promise.all([
    loadDiscovery(db, user.id, today, criteria),
    ideasRepo.pipeline(),
    relationships.listEntities("theme"),
    ideasRepo.signals(),
    loadSignalTrackRecord(db, user.id, today),
  ]);
  const found = foundByOrion(signals);
  const [foundSecurities, foundEvidence] = await Promise.all([
    securityMasterRepository(db).findByIdsWithExchange(found.map((s) => s.securityId)),
    loadFoundEvidence(db, user.id, found.map((s) => s.securityId), today),
  ]);
  const stageOf = new Map(ideas.map((i) => [i.securityId, i.stage]));
  const themes = await Promise.all(
    themeRows.map(async (t) => ({ id: t.id, name: t.name, description: t.description, ...themeMembers(t.id, await relationships.forEntity(t.id), today) })),
  );
  const inScope = (e: DiscoveryEntry) => (!tier || e.coverage.tier === tier) && (!newSectorsOnly || (e.sector !== null && !discovery.heldSectors.has(e.sector)));
  const byId = new Map(discovery.entries.map((e) => [e.security.id, e]));
  const counts = new Map<CoverageTier, number>();
  for (const e of discovery.entries) counts.set(e.coverage.tier, (counts.get(e.coverage.tier) ?? 0) + 1);

  return (
    <div className="mt-8 flex flex-col gap-10">
      <section aria-labelledby="tiers">
        <h2 id="tiers" className="text-lg font-semibold">
          Coverage
        </h2>
        <ul className="mt-2 flex flex-col gap-1 text-sm">
          {COVERAGE_TIERS.map((t) => (
            <li key={t.tier}>
              <strong>{t.label}</strong>: {counts.get(t.tier) ?? 0}. <span className="text-muted">{t.meaning}</span>
            </li>
          ))}
        </ul>
        {discovery.leftOut.size > 0 && (
          <p className="mt-2 text-sm text-muted">
            Left out because they are not companies: {[...discovery.leftOut].map(([kind, n]) => `${n.toLocaleString("en-AU")} ${NOT_A_COMPANY_LABELS[kind]}`).join("; ")}. Search still finds them.
          </p>
        )}
        {discovery.truncated && (
          <p role="status" className="mt-2 text-sm">
            Only the first {discovery.entries.length.toLocaleString("en-AU")} active listings (by ticker) are read; the rest are left out of these counts and screens.
          </p>
        )}
      </section>

      <FoundByOrion signals={found} securities={foundSecurities} stageOf={stageOf} evidence={foundEvidence} />
      <SignalRecord view={signalRecord} />
      <SignalBacktest />
      <SignalReviews view={signalRecord} />
      <IdeaPipeline ideas={ideas} />
      <Themes themes={themes} />

      <section aria-labelledby="screen">
        <h2 id="screen" className="text-lg font-semibold">
          Screen
        </h2>
        <form action="/research/discover" className="mt-3 flex flex-col gap-3 text-sm">
          {Array.from({ length: FORM_ROWS }, (_, i) => (
            <fieldset key={i} className="flex flex-wrap items-end gap-2">
              <legend className="sr-only">Criterion {i + 1}</legend>
              <label className="flex flex-col gap-1">
                Field {i + 1}
                <select name="field" defaultValue={criteria[i]?.field ?? ""} className="rounded border border-border bg-transparent px-2 py-1.5">
                  <option value="">None</option>
                  {SCREEN_FIELDS.map((f) => (
                    <option key={f.code} value={f.code}>
                      {f.label}
                    </option>
                  ))}
                </select>
              </label>
              <label className="flex flex-col gap-1">
                Rule {i + 1}
                <select name="op" defaultValue={criteria[i]?.operator ?? "at_least"} className="rounded border border-border bg-transparent px-2 py-1.5">
                  <option value="at_least">at least</option>
                  <option value="at_most">at most</option>
                </select>
              </label>
              <label className="flex flex-col gap-1">
                Threshold {i + 1}
                <input name="min" inputMode="decimal" defaultValue={criteria[i]?.threshold.toString() ?? ""} maxLength={20} className="w-28 rounded border border-border bg-transparent px-2 py-1.5" />
              </label>
            </fieldset>
          ))}
          <p className="text-muted">Percentages as fractions: 0.15 means 15%. Multiples as plain numbers: 2 means 2x.</p>
          <div className="flex flex-wrap items-end gap-4">
            <label className="flex flex-col gap-1">
              Coverage
              <select name="tier" defaultValue={tier ?? ""} className="rounded border border-border bg-transparent px-2 py-1.5">
                <option value="">All</option>
                {COVERAGE_TIERS.map((t) => (
                  <option key={t.tier} value={t.tier}>
                    {t.label}
                  </option>
                ))}
              </select>
            </label>
            <label className="flex items-center gap-2">
              <input type="checkbox" name="newSectors" value="1" defaultChecked={newSectorsOnly} />
              Only sectors I don&apos;t hold yet
            </label>
            <button type="submit" className="rounded border border-border px-3 py-1.5">
              Run screen
            </button>
          </div>
        </form>
        {problems.length > 0 && (
          <div role="alert" className="mt-3 text-sm text-red-700 dark:text-red-400">
            <ul>
              {problems.map((p) => (
                <li key={p}>{p}</li>
              ))}
            </ul>
          </div>
        )}
        {criteria.length > 0 && (
          <dl className="mt-3 text-xs text-muted">
            {criteria.map((c) => (
              <div key={c.field + c.operator}>
                <dt className="inline font-medium">{fieldOf(c.field)?.label}: </dt>
                <dd className="inline">{fieldOf(c.field)?.definition}</dd>
              </div>
            ))}
          </dl>
        )}
      </section>

      {discovery.screen ? (
        <ScreenTable discovery={discovery.screen.filter((r) => inScope(byId.get(r.securityId)!))} byId={byId} criteria={criteria} />
      ) : (
        <CoverageList entries={discovery.entries.filter(inScope)} />
      )}
    </div>
  );
}

function SecurityCell({ entry }: { entry: DiscoveryEntry }) {
  return (
    <td className="py-1 pr-3">
      <Link href={`/research/security/${entry.security.id}`} className="underline">
        {entry.security.exchangeCode}:{entry.security.ticker}
      </Link>{" "}
      <span className="text-muted">{entry.security.name}</span>
    </td>
  );
}

const tierLabel = (t: CoverageTier) => COVERAGE_TIERS.find((x) => x.tier === t)!.label;

const TIER_ORDER: Record<CoverageTier, number> = { covered: 0, monitored: 1, universe: 2 };

/** Companies followed closely before the rest of the market, each group in its own (alphabetical) order. */
const closestFirst = (entries: readonly DiscoveryEntry[]) => [...entries].sort((a, b) => TIER_ORDER[a.coverage.tier] - TIER_ORDER[b.coverage.tier]);

function CoverageList({ entries }: { entries: readonly DiscoveryEntry[] }) {
  if (entries.length === 0) return <p className="text-sm text-muted">No securities match.</p>;
  return (
    <section aria-labelledby="list">
      <h2 id="list" className="text-lg font-semibold">
        Securities ({entries.length})
      </h2>
      <table className="mt-2 w-full text-left text-sm">
        <thead>
          <tr className="border-b border-border">
            <th className="py-1 pr-3">Security</th>
            <th className="py-1 pr-3">Coverage</th>
            <th className="py-1 pr-3">Sector</th>
            <th className="py-1 pr-3">For the next tier</th>
          </tr>
        </thead>
        <tbody>
          {closestFirst(entries).slice(0, LIST_LIMIT).map((e) => (
            <tr key={e.security.id} className="border-b border-border/50">
              <SecurityCell entry={e} />
              <td className="py-1 pr-3">
                {tierLabel(e.coverage.tier)}
                {e.held ? ", held" : e.watched ? ", watched" : ""}
              </td>
              <td className="py-1 pr-3">{e.sector ?? <span className="text-muted">Not set</span>}</td>
              <td className="py-1 pr-3 text-muted">{e.coverage.missing.join(", ") || "Nothing"}</td>
            </tr>
          ))}
        </tbody>
      </table>
      {entries.length > LIST_LIMIT && <p className="mt-2 text-sm text-muted">Showing the first {LIST_LIMIT}; narrow by coverage or add a screen.</p>}
    </section>
  );
}

function ScreenTable({ discovery, byId, criteria }: { discovery: readonly ScreenResult[]; byId: ReadonlyMap<string, DiscoveryEntry>; criteria: readonly ScreenCriterion[] }) {
  const passing = discovery.filter((r) => r.passedAll).length;
  return (
    <section aria-labelledby="results">
      <h2 id="results" className="text-lg font-semibold">
        Results: {passing} of {discovery.length} pass every criterion
      </h2>
      <div className="mt-2 overflow-x-auto">
        <table className="w-full text-left text-sm">
          <thead>
            <tr className="border-b border-border">
              <th className="py-1 pr-3">Security</th>
              <th className="py-1 pr-3">Coverage</th>
              {criteria.map((c) => (
                <th key={c.field + c.operator} className="py-1 pr-3">
                  {fieldOf(c.field)?.label} {c.operator === "at_least" ? "≥" : "≤"} {format(c.threshold, fieldOf(c.field))}
                </th>
              ))}
              <th className="py-1 pr-3">Passed</th>
            </tr>
          </thead>
          <tbody>
            {discovery.slice(0, LIST_LIMIT).map((r) => {
              const entry = byId.get(r.securityId)!;
              return (
                <tr key={r.securityId} className="border-b border-border/50">
                  <SecurityCell entry={entry} />
                  <td className="py-1 pr-3">{tierLabel(entry.coverage.tier)}</td>
                  {r.results.map((x) => (
                    <td key={x.criterion.field + x.criterion.operator} className={`py-1 pr-3 ${x.passed ? "" : "text-muted"}`}>
                      {x.passed ? "Yes: " : "No: "}
                      {show(x.value, fieldOf(x.criterion.field))}
                      {x.value.value !== null && x.value.note ? <span className="text-muted"> ({x.value.note})</span> : null}
                    </td>
                  ))}
                  <td className="py-1 pr-3">
                    {r.passedCount} of {r.results.length}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      {discovery.length > LIST_LIMIT && <p className="mt-2 text-sm text-muted">Showing the first {LIST_LIMIT}.</p>}
    </section>
  );
}

function Themes({ themes }: { themes: readonly ({ id: string; name: string; description: string | null } & ThemeSummary)[] }) {
  return (
    <section aria-labelledby="themes">
      <h2 id="themes" className="text-lg font-semibold">
        Themes
      </h2>
      <p className="mt-1 text-sm text-muted">
        Trends or emerging industries and the companies exposed to them. Add a theme and its members under &ldquo;Links to other companies and themes&rdquo; on a company&apos;s research page; each link
        should carry the source that shows the exposure.
      </p>
      {themes.length === 0 ? (
        <p className="mt-2 text-sm text-muted">No themes yet.</p>
      ) : (
        <ul className="mt-2 flex flex-col gap-3 text-sm">
          {themes.map((t) => (
            <li key={t.id}>
              <Link href={`/research/entity/${t.id}`} className="font-medium underline">
                {t.name}
              </Link>{" "}
              <span className="text-muted">
                {t.members.length} {t.members.length === 1 ? "company" : "companies"}
                {t.unsourced > 0 ? `, ${t.unsourced} without a source yet` : ""}
              </span>
              {t.description && <p className="text-muted">{t.description}</p>}
              {t.members.length > 0 && (
                <p>
                  {t.members.map((m, i) => (
                    <span key={m.securityId}>
                      {i > 0 && ", "}
                      <Link href={`/research/security/${m.securityId}`} className="underline">
                        {m.label}
                      </Link>
                      {m.sources.length === 0 && <span className="text-muted"> (no source)</span>}
                    </span>
                  ))}
                </p>
              )}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

/** How long ASX pre-screens stay in "Found by Orion" (the ASX follow-up runs monthly, a few names at a time). */
const ASX_FOUND_DAYS = 90;

/** The latest run of one reference family (e.g. "prescreen:"), in the order the job recorded it (best first). */
function latestRun(signals: readonly IdeaSignal[], prefix: string): IdeaSignal[] {
  const mine = signals.filter((s) => s.reference.startsWith(prefix));
  const latest = mine.reduce<string | null>((ref, s) => (ref === null || s.reference > ref ? s.reference : ref), null);
  return mine.filter((s) => s.reference === latest).sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime());
}

/**
 * Discovery candidates: the latest US pre-screen in rank order, the latest
 * inflection screen (companies turning up), then the ASX follow-ups of the
 * last 90 days, newest first.
 */
function foundByOrion(signals: readonly IdeaSignal[]): IdeaSignal[] {
  const prescreens = signals.filter((s) => s.kind === "discovery_prescreen");
  const since = Date.now() - ASX_FOUND_DAYS * 24 * 3600 * 1000;
  const asx = prescreens.filter((s) => s.reference.startsWith("prescreen-asx:") && s.createdAt.getTime() >= since).sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime());
  return [...latestRun(prescreens, "prescreen:"), ...latestRun(signals.filter((s) => s.kind === "discovery_inflection"), "inflection:"), ...asx];
}

function FoundByOrion({
  signals,
  securities,
  stageOf,
  evidence,
}: {
  signals: readonly IdeaSignal[];
  securities: ReadonlyMap<string, { ticker: string; exchangeCode: string; name: string }>;
  stageOf: ReadonlyMap<string, IdeaStage>;
  evidence: ReadonlyMap<string, DiscoveryEvidence>;
}) {
  return (
    <section aria-labelledby="found-by-orion">
      <h2 id="found-by-orion" className="text-lg font-semibold">
        Found by Orion
      </h2>
      <p className="mt-1 text-sm text-muted">
        Each month Orion pre-screens every US company that files with the SEC on two years of figures (profitability, cash generation, growth, balance sheet) and opens the best ones you do not hold, watch or already
        have as ideas. A pre-screen is a first look, not a quality score: no price, valuation or judgement is in it. A second screen for US companies turning up is switched off: tested on 2016-2021, the companies it picked did worse than
        average two years later. There is no free source of figures for the whole ASX, so on the 20th Orion pre-screens a few ASX companies
        that recent director-dealing, substantial-holder or takeover announcements point to, on figures standardised by FinancialFilings that are not checked against the annual report.
      </p>
      {signals.length === 0 ? (
        <p className="mt-2 text-sm text-muted">Nothing found yet. The first run is on the first Saturday of the month, after the US figures are refreshed.</p>
      ) : (
        <ol className="mt-2 flex flex-col gap-2 text-sm">
          {signals.map((s) => {
            const sec = securities.get(s.securityId);
            const stage = stageOf.get(s.securityId);
            return (
              <li key={s.id}>
                <Link href={`/research/security/${s.securityId}`} className="font-medium underline">
                  {sec ? `${sec.exchangeCode}:${sec.ticker}` : "Unknown"}
                </Link>{" "}
                <span className="text-muted">{sec?.name}</span>
                {stage && <span className="ml-1 text-xs text-muted">({IDEA_STAGE_LABELS[stage]})</span>}
                <div className="text-xs text-muted">
                  <span className="font-medium">Why it surfaced:</span> {s.summary}
                </div>
                {evidence.has(s.securityId) && <div className="text-xs">{discoveryEvidenceLine(evidence.get(s.securityId)!)}</div>}
              </li>
            );
          })}
        </ol>
      )}
    </section>
  );
}

function IdeaPipeline({ ideas }: { ideas: readonly IdeaStep[] }) {
  return (
    <section aria-labelledby="ideas">
      <h2 id="ideas" className="text-lg font-semibold">
        Idea pipeline
      </h2>
      {ideas.length === 0 ? (
        <p className="mt-2 text-sm text-muted">No ideas yet. Open a security and record where you spotted it.</p>
      ) : (
        <div className="mt-2 grid gap-4 sm:grid-cols-2 lg:grid-cols-5">
          {IDEA_STAGES.map((stage) => {
            const here = ideas.filter((i) => i.stage === stage);
            return (
              <div key={stage}>
                <h3 className="text-sm font-semibold">
                  {IDEA_STAGE_LABELS[stage]} ({here.length})
                </h3>
                <ul className="mt-1 flex flex-col gap-2 text-sm">
                  {here.map((i) => (
                    <li key={i.id}>
                      <Link href={`/research/security/${i.securityId}`} className="underline">
                        {i.exchangeCode}:{i.ticker}
                      </Link>{" "}
                      <span className="text-muted">
                        {i.occurredOn}: {i.reason}
                      </span>
                    </li>
                  ))}
                </ul>
              </div>
            );
          })}
        </div>
      )}
    </section>
  );
}
