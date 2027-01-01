import Link from "next/link";
import { connection } from "next/server";
import { Suspense } from "react";
import { requireUserDb } from "@/core/auth/require-user-db";
import { loadUnfollowed } from "@/core/research/unfollowed";
import { researchRepository } from "@/core/db/repositories/research";
import { ideasRepository, type IdeaSignal, type IdeaStep } from "@/core/db/repositories/ideas";
import { relationshipsRepository } from "@/core/db/repositories/relationships";
import { securityMasterRepository } from "@/core/db/repositories/securities";
import { setAsideDraftsRepository } from "@/core/db/repositories/set-aside-drafts";
import type { getDb } from "@/core/db/server";
import { dateInTimeZone, type Decimal, type PlainDate } from "@/core/finance";
import { COVERAGE_TIERS, type CoverageTier, type ScreenCriterion, type ScreenResult, type ScreenValue } from "@/core/research/discovery";
import { discoveryEvidenceLine, type DiscoveryEvidence } from "@/core/research/discovery-evidence";
import { lastFourLine, latestQuarterLine, loadLatestQuarters, type LatestQuarter } from "@/core/research/latest-quarter";
import { loadPriceChecks, priceCheckLine, type PriceCheck } from "@/core/research/price-check";
import { loadFoundEvidence } from "@/core/research/found-evidence";
import { IDEA_STAGE_LABELS, IDEA_STAGES, type IdeaChoice, type IdeaStage } from "@/core/research/ideas";
import type { FirstLook } from "@/core/research/first-looks";
import { foundByOrion, isOpenIdea } from "@/core/research/new-companies";
import { caseDismissed } from "@/core/research/waiting";
import { loadNewCompanies } from "@/core/research/new-companies-load";
import { NOT_A_COMPANY_LABELS } from "@/core/research/not-a-company";
import { loadSignalTrackRecord } from "@/core/research/signal-outlooks";
import { themeMembers } from "@/core/research/themes";
import { companyHref } from "@/lib/company-links";
import { readableSignal } from "@/core/research/signal-text";
import { datesInWords, shortDate } from "@/lib/ui/dates";
import { Empty, Fold, LinkRow, List, PageTitle, Section, TabBar, Tag } from "@/lib/ui/kit";
import { PhoneTable } from "@/lib/ui/phone-table";
import { LoadingScreen } from "@/lib/ui/loading-screen";
import { foundFigures } from "../services/found-figures";
import { loadDiscovery, SCREEN_FIELDS, type DiscoveryEntry, type ScreenField } from "../services/discovery";
import { ResultForm } from "@/lib/ui/result-form";
import { chooseIdeaAction } from "./idea-actions";
import { FIELD } from "./field";
import { all, readCriteria, RuleHead, ScreenForm, type Params } from "./screen-form";
import { FirstLooks, PassedOver } from "./first-looks";
import { ResearchPipeline } from "./pipeline";
import { SignalBacktest, SignalRecord, SignalReviews } from "./signal-outlook";

type Database = ReturnType<typeof getDb>;
const FORM_ROWS = 3;
const RESULT_LIMIT = 200;
const LIST_LIMIT = 40;

const PARTS = [
  { id: "found", label: "Found" },
  { id: "pipeline", label: "Pipeline" },
  { id: "looks", label: "Looked at" },
  { id: "ideas", label: "Ideas" },
  { id: "screen", label: "Screen" },
  { id: "signals", label: "Signals" },
  { id: "themes", label: "Themes" },
] as const;
type Part = (typeof PARTS)[number]["id"];

/** Discovery (issue #203): what Orion found, the ideas being followed, and transparent screens over the securities it knows. */
export function DiscoverPage({ searchParams }: { searchParams: Promise<Params> }) {
  return (
    <div className="page flex flex-col gap-6">
      <PageTitle title="Discover" back={{ href: "/research", label: "Companies" }}>
        New companies worth a look, and how good Orion&apos;s hints have been.
      </PageTitle>
      <Suspense fallback={<LoadingScreen parts={["tabs", "heading", "text", "story", "story"]} className="flex flex-col gap-6" />}>
        <DiscoverContent searchParams={searchParams} />
      </Suspense>
    </div>
  );
}

/** Which part to show. Older links to a screen carry only its rules. */
function partOf(params: Params): Part {
  const asked = all(params.show)[0];
  const found = PARTS.find((p) => p.id === asked);
  if (found) return found.id;
  return params.field !== undefined || params.tier !== undefined || params.newSectors !== undefined ? "screen" : "found";
}

async function DiscoverContent({ searchParams }: { searchParams: Promise<Params> }) {
  await connection();
  const ctx = await requireUserDb();
  if (!ctx.ok) return <Empty>{ctx.message}</Empty>;
  const { db, user } = ctx;
  const params = await searchParams;
  const part = partOf(params);
  const today = dateInTimeZone(new Date(), "Australia/Sydney");
  return (
    <>
      <TabBar label="Discover" tabs={PARTS.map((p) => ({ href: `/research/discover?show=${p.id}`, label: p.label, current: p.id === part }))} />
      {part === "found" && <Found db={db} userId={user.id} today={today} />}
      {part === "pipeline" && <ResearchPipeline db={db} userId={user.id} today={today} />}
      {part === "looks" && <FirstLooks db={db} userId={user.id} today={today} query={all(params.q)[0] ?? ""} />}
      {part === "ideas" && <Ideas ideas={await ideasRepository(db, user.id).pipeline()} today={today} />}
      {part === "screen" && <Screen db={db} userId={user.id} today={today} params={params} />}
      {part === "signals" && <Signals db={db} userId={user.id} today={today} />}
      {part === "themes" && <Themes db={db} userId={user.id} today={today} />}
    </>
  );
}

interface PartProps {
  readonly db: Database;
  readonly userId: string;
  readonly today: PlainDate;
}

async function Signals({ db, userId, today }: PartProps) {
  const view = await loadSignalTrackRecord(db, userId, today);
  return (
    <>
      <SignalRecord view={view} />
      <SignalReviews view={view} />
      <SignalBacktest />
    </>
  );
}

async function Found({ db, userId, today }: PartProps) {
  const now = new Date();
  const ideasRepo = ideasRepository(db, userId);
  const [ideas, signals, newCompanies, setAside, { companies: finds }] = await Promise.all([
    ideasRepo.pipeline(),
    ideasRepo.signals(),
    loadNewCompanies(db, userId, now),
    setAsideDraftsRepository(db, userId).all(),
    loadUnfollowed(db, userId, today, researchRepository(db, userId).listReports()),
  ]);
  const best = finds[0];
  const found = foundByOrion(signals, now);
  const ready = newCompanies.filter((c) => c.next.who === "ollie" && !caseDismissed(c, setAside ?? new Map()));
  const ids = found.map((s) => s.securityId);
  const [securities, evidence, checks, quarters] = await Promise.all([securityMasterRepository(db).findByIdsWithExchange(ids), loadFoundEvidence(db, userId, ids, today), loadPriceChecks(db, ids), loadLatestQuarters(db, ids, today)]);
  return (
    <>
      {best && (
        <List label="Researched by Claude">
          <LinkRow
            href="/research#not-on-your-watchlist"
            title={finds.length === 1 ? "1 company Claude researched" : `${finds.length} companies Claude researched`}
            detail={`You don't own or watch ${finds.length === 1 ? "it" : "them"}.${best.score?.total ? ` Best score: ${best.name}, ${best.score.total.toFixed(0)}${best.score.draft ? " as a draft" : ""}.` : ""}`}
          />
        </List>
      )}
      {ready.length > 0 && (
        <List label="New companies ready for you">
          <LinkRow href="/research/waiting#ready-cases" tag={<Tag tone="attention">Decide</Tag>} title={ready.length === 1 ? "A new company is ready for you" : `${ready.length} new companies are ready for you`} detail={`${new Intl.ListFormat("en-GB").format(ready.map((c) => c.name))}. The whole case is written.`} />
        </List>
      )}
      <FoundByOrion today={today} signals={found} securities={securities} stageOf={new Map(ideas.map((i) => [i.securityId, i.stage]))} evidence={evidence} checks={checks} quarters={quarters} looks={new Map(newCompanies.flatMap((c) => (c.next.step === "looked_at" && c.firstLook ? [[c.securityId, c.firstLook] as const] : [])))} />
    </>
  );
}

function Choice({ securityId, choice, button, name }: { securityId: string; choice: IdeaChoice; button: string; name: string }) {
  return (
    <ResultForm action={chooseIdeaAction} button={button} label={`${button}: ${name}`} className="text-sm">
      <input type="hidden" name="securityId" value={securityId} />
      <input type="hidden" name="choice" value={choice} />
    </ResultForm>
  );
}

function FoundByOrion({
  signals,
  securities,
  stageOf,
  evidence,
  checks,
  quarters,
  looks,
  today,
}: {
  today: PlainDate;
  signals: readonly IdeaSignal[];
  securities: ReadonlyMap<string, { ticker: string; exchangeCode: string; name: string }>;
  stageOf: ReadonlyMap<string, IdeaStage>;
  evidence: ReadonlyMap<string, DiscoveryEvidence>;
  checks: ReadonlyMap<string, PriceCheck>;
  quarters: ReadonlyMap<string, LatestQuarter>;
  /** Those Claude looked at and passed over. */
  looks: ReadonlyMap<string, FirstLook>;
}) {
  const open = signals.filter((s) => isOpenIdea(stageOf.get(s.securityId) ?? null));
  // Still to be looked at first.
  const shown = [...open.filter((s) => !looks.has(s.securityId)), ...open.filter((s) => looks.has(s.securityId))];
  const closed = signals.length - shown.length;
  return (
    <Section title="Found by Orion" id="found-by-orion">
      <p className="mb-3 text-[0.9375rem] text-muted">Companies that looked best on their last two years of figures. It is a first look, not a quality score: no price, valuation or judgement is in it.</p>
      {signals.length === 0 ? (
        <Empty>Nothing found yet. Orion looks each morning until it finds its first companies, then on the first Saturday of each month and whenever most of them have been researched.</Empty>
      ) : (
        <ol aria-label="Found by Orion" className="card divide-y divide-border px-4 empty:hidden">
          {shown.map((s) => {
            const sec = securities.get(s.securityId);
            const stage = stageOf.get(s.securityId);
            const check = checks.get(s.securityId);
            const figures = foundFigures(check, quarters.get(s.securityId));
            const newest = latestQuarterLine(quarters.get(s.securityId));
            const lastFour = lastFourLine(quarters.get(s.securityId));
            return (
              <li key={s.id} className="py-3.5 text-[0.9375rem] leading-snug">
                <Link href={companyHref(s.securityId)} className="block">
                  <span className="block font-semibold">{sec?.name ?? "Unknown company"}</span>
                  <span className="mt-0.5 block text-[0.84375rem] text-muted">
                    {sec && `${sec.exchangeCode}:${sec.ticker}`}
                    {stage && `, ${IDEA_STAGE_LABELS[stage].toLowerCase()}`}
                  </span>
                </Link>
                {(!check || "missing" in check) && <p className="mt-1.5">{priceCheckLine(check)}</p>}
                {figures.length > 0 && (
                  <dl className="mt-3 grid grid-cols-2 gap-x-4 gap-y-3 tabular-nums sm:grid-cols-4">
                    {figures.map((f) => (
                      <div key={f.label}>
                        <dt className="text-[0.84375rem] text-muted">{f.label}</dt>
                        <dd className="font-semibold">
                          {f.value}
                          {f.note && <span className="block text-[0.84375rem] font-normal text-muted">{f.note}</span>}
                        </dd>
                      </div>
                    ))}
                  </dl>
                )}
                {looks.has(s.securityId) && <PassedOver look={looks.get(s.securityId)!} today={today} />}
                <details className="mt-1">
                  <summary className="flex min-h-11 items-center text-[0.9375rem] text-muted">Why it surfaced</summary>
                  <div className="flex flex-col gap-1.5 pb-2">
                    <p>{datesInWords(readableSignal(s.summary), today)}</p>
                    {check && !("missing" in check) && <p>{priceCheckLine(check)}</p>}
                    {lastFour && <p>{lastFour}</p>}
                    {newest && <p>{datesInWords(newest, today)}</p>}
                  </div>
                </details>
                {evidence.has(s.securityId) && <p className="text-[0.84375rem] text-muted">{discoveryEvidenceLine(evidence.get(s.securityId)!)}</p>}
                {stage === "triaged" && evidence.get(s.securityId)?.research === "none" && <p className="mt-1 text-[0.84375rem] font-semibold">You asked for this one next.</p>}
                {(stage === "spotted" || stage === "triaged") && (
                  <div className="mt-2 flex flex-wrap gap-3 pb-1">
                    {stage === "spotted" && <Choice securityId={s.securityId} choice="research_next" button="Research next" name={sec?.name ?? "this company"} />}
                    <Choice securityId={s.securityId} choice="not_for_me" button="Not for me" name={sec?.name ?? "this company"} />
                  </div>
                )}
              </li>
            );
          })}
        </ol>
      )}
      {closed > 0 && (
        <p className="mt-3 text-[0.9375rem] text-muted">
          {closed} {closed === 1 ? "company you have" : "companies you have"} decided on or turned down {closed === 1 ? "is" : "are"} not shown here.{" "}
          <Link className="tap font-semibold text-accent" href="/research/discover?show=ideas">
            See every idea
          </Link>
        </p>
      )}
      <div className="mt-4 flex flex-col gap-3">
        <Fold summary="How Orion looks">
          <p>
            Each month it checks every US company that files with the SEC on profitability, cash generation, growth and balance sheet, and opens the best ones you don&apos;t hold, watch or already have as ideas.
          </p>
          <p className="mt-2">
            There is no free source of figures for the whole ASX. So on the 20th it checks a few ASX companies that recent director dealing, substantial holder or takeover announcements point to, on figures
            standardised by FinancialFilings that are not checked against the annual report.
          </p>
          <p className="mt-2 text-muted">A second check, for US companies turning a corner, is switched off: tested on 2016-2021, its picks did worse than average two years later.</p>
        </Fold>
        <List>
          <LinkRow opens href="/research/discover/market" title="US market scan" detail="Set your own rules over every US company" />
        </List>
      </div>
    </Section>
  );
}

function Ideas({ ideas, today }: { ideas: readonly IdeaStep[]; today: PlainDate }) {
  const stages = IDEA_STAGES.map((stage) => ({ stage, here: ideas.filter((i) => i.stage === stage) }));
  return (
    <Section title="Your ideas">
      {ideas.length === 0 ? (
        <Empty>No ideas yet. Open a company and, under My notes, say where you spotted it.</Empty>
      ) : (
        <div className="flex flex-col gap-6">
          <dl className="card grid grid-cols-5 divide-x divide-border py-3 text-center">
            {stages.map(({ stage, here }) => (
              <div key={stage} className="flex min-w-0 flex-col-reverse">
                <dt className="text-[0.75rem] text-muted md:text-sm">{IDEA_STAGE_LABELS[stage]}</dt>
                <dd className={`figure-lg text-xl font-semibold ${here.length === 0 ? "text-muted" : ""}`}>{here.length}</dd>
              </div>
            ))}
          </dl>
          {stages
            .filter((s) => s.here.length > 0)
            .map(({ stage, here }) => (
              <div key={stage}>
                <h3 className="mb-2 font-semibold">{IDEA_STAGE_LABELS[stage]}</h3>
                <List label={IDEA_STAGE_LABELS[stage]}>
                  {here.map((i) => (
                    <LinkRow
                      key={i.id}
                      href={companyHref(i.securityId, "idea-pipeline")}
                      title={i.securityName}
                      detail={
                        <>
                          {i.exchangeCode}:{i.ticker}, {shortDate(i.occurredOn, today)}
                          <span className="mt-1 line-clamp-3">{datesInWords(readableSignal(i.reason), today)}</span>
                        </>
                      }
                    />
                  ))}
                </List>
              </div>
            ))}
        </div>
      )}
    </Section>
  );
}

async function Themes({ db, userId, today }: PartProps) {
  const relationships = relationshipsRepository(db, userId);
  const themes = await Promise.all((await relationships.listEntities("theme")).map(async (t) => ({ id: t.id, name: t.name, description: t.description, ...themeMembers(t.id, await relationships.forEntity(t.id), today) })));
  return (
    <Section title="Themes">
      <p className="mb-3 text-[0.9375rem] text-muted">Trends and new industries, and the companies exposed to them. Add one from a company&apos;s Research tab, under links to other companies and themes.</p>
      {themes.length === 0 ? (
        <Empty>No themes yet.</Empty>
      ) : (
        <ul className="card divide-y divide-border px-4">
          {themes.map((t) => (
            <li key={t.id} className="py-3.5 text-[0.9375rem] leading-snug">
              <Link href={`/research/entity/${t.id}`} className="block font-semibold">
                {t.name}
              </Link>
              <p className="mt-0.5 text-[0.84375rem] text-muted">
                {t.members.length} {t.members.length === 1 ? "company" : "companies"}
                {t.unsourced > 0 ? `, ${t.unsourced} without a source yet` : ""}
              </p>
              {t.description && <p className="mt-1.5">{t.description}</p>}
              {t.members.length > 0 && (
                <p className="mt-2 flex flex-wrap gap-2">
                  {t.members.map((m) => (
                    <Link key={m.securityId} href={companyHref(m.securityId)} className="inline-flex min-h-11 items-center rounded-lg bg-surface px-3 font-medium md:min-h-9">
                      {m.label}
                      {m.sources.length === 0 && <span className="ml-1.5 font-normal text-muted">(no source)</span>}
                    </Link>
                  ))}
                </p>
              )}
            </li>
          ))}
        </ul>
      )}
    </Section>
  );
}

const fieldOf = (code: string): ScreenField | undefined => SCREEN_FIELDS.find((f) => f.code === code);

function format(d: Decimal, field: ScreenField | undefined): string {
  if (field?.measure === "ratio") return `${d.times(100).toFixed(1)}%`;
  if (field?.measure === "multiple") return `${d.toFixed(2)}x`;
  return d.toFixed(0);
}

async function Screen({ db, userId, today, params }: PartProps & { params: Params }) {
  const tier = COVERAGE_TIERS.find((t) => t.tier === all(params.tier)[0])?.tier;
  const newSectorsOnly = all(params.newSectors)[0] === "1";
  const { criteria, problems } = readCriteria(params, fieldOf);
  const discovery = await loadDiscovery(db, userId, today, criteria);
  const inScope = (e: DiscoveryEntry) => (!tier || e.coverage.tier === tier) && (!newSectorsOnly || (e.sector !== null && !discovery.heldSectors.has(e.sector)));
  const byId = new Map(discovery.entries.map((e) => [e.security.id, e]));
  const counts = new Map<CoverageTier, number>();
  for (const e of discovery.entries) counts.set(e.coverage.tier, (counts.get(e.coverage.tier) ?? 0) + 1);
  const results = discovery.screen?.filter((r) => inScope(byId.get(r.securityId)!));

  return (
    <>
      {results && <Results results={results} byId={byId} criteria={criteria} />}
      <Section title="Screen">
        <p className="mb-3 text-[0.9375rem] text-muted">A company passes when it meets every rule you set. There is no hidden score, and a company without stored accounts says so.</p>
        <ScreenForm
          action="/research/discover"
          rows={FORM_ROWS}
          fields={SCREEN_FIELDS}
          criteria={criteria}
          problems={problems}
          hint="Type 15 for 15%, and 2 for 2x."
          button="Run screen"
        >
          <input type="hidden" name="show" value="screen" />
          <label className="flex flex-col gap-1 md:max-w-xs">
            How closely you follow it
            <select name="tier" defaultValue={tier ?? ""} className={FIELD}>
              <option value="">Any</option>
              {COVERAGE_TIERS.map((t) => (
                <option key={t.tier} value={t.tier}>
                  {t.label}
                </option>
              ))}
            </select>
          </label>
          <label className="flex min-h-11 items-center gap-2.5 text-[0.9375rem]">
            <input type="checkbox" name="newSectors" value="1" defaultChecked={newSectorsOnly} />
            Only sectors I don&apos;t hold yet
          </label>
        </ScreenForm>
      </Section>
      <Section title="Coverage">
        <List label="Coverage">
          {COVERAGE_TIERS.map((t) => (
            <LinkRow key={t.tier} href={`/research/discover?show=screen&tier=${t.tier}#companies`} title={t.label} detail={t.meaning} right={(counts.get(t.tier) ?? 0).toLocaleString("en-AU")} />
          ))}
        </List>
        {discovery.leftOut.size > 0 && (
          <p className="mt-2.5 text-sm text-muted">
            Left out because they are not companies: {[...discovery.leftOut].map(([kind, n]) => `${n.toLocaleString("en-AU")} ${NOT_A_COMPANY_LABELS[kind]}`).join("; ")}. Search still finds them.
          </p>
        )}
        {discovery.truncated && (
          <p role="status" className="mt-2.5 text-[0.9375rem]">
            Only the first {discovery.entries.length.toLocaleString("en-AU")} active listings (by ticker) are read; the rest are left out of these counts and screens.
          </p>
        )}
      </Section>
      {!results && (tier || newSectorsOnly) && <CoverageList entries={discovery.entries.filter(inScope)} title={tier ? tierLabel(tier) : "In sectors you don't hold"} />}
    </>
  );
}

const tierLabel = (t: CoverageTier) => COVERAGE_TIERS.find((x) => x.tier === t)!.label;
const TIER_ORDER: Record<CoverageTier, number> = { covered: 0, monitored: 1, universe: 2 };
/** Companies followed closely before the rest of the market, each group in its own (alphabetical) order. */
const closestFirst = (entries: readonly DiscoveryEntry[]) => [...entries].sort((a, b) => TIER_ORDER[a.coverage.tier] - TIER_ORDER[b.coverage.tier]);

function CoverageList({ entries, title }: { entries: readonly DiscoveryEntry[]; title: string }) {
  return (
    <Section title={`${title}: ${entries.length.toLocaleString("en-AU")}`} id="companies">
      {entries.length === 0 ? (
        <Empty>No companies here.</Empty>
      ) : (
        <List label={title}>
          {closestFirst(entries)
            .slice(0, LIST_LIMIT)
            .map((e) => (
              <LinkRow
                key={e.security.id}
                href={companyHref(e.security.id)}
                title={e.security.name}
                detail={`${e.security.exchangeCode}:${e.security.ticker}${e.held ? ", held" : e.watched ? ", watched" : ""}${e.sector ? `, ${e.sector}` : ""}${e.coverage.missing.length > 0 ? `. Still needs: ${e.coverage.missing.join(", ")}` : ""}`}
              />
            ))}
        </List>
      )}
      {entries.length > LIST_LIMIT && <p className="mt-2.5 text-sm text-muted">Showing the first {LIST_LIMIT}. Set a rule above to narrow it down, or search by name.</p>}
    </Section>
  );
}

function value(v: ScreenValue, field: ScreenField | undefined): string {
  return v.value === null ? "none" : format(v.value, field);
}

function Results({ results, byId, criteria }: { results: readonly ScreenResult[]; byId: ReadonlyMap<string, DiscoveryEntry>; criteria: readonly ScreenCriterion[] }) {
  const passing = results.filter((r) => r.passedAll).length;
  return (
    <Section title={`Results: ${passing} of ${results.length} pass every rule`}>
      <PhoneTable
        label="Screen results"
        columns={["Company", ...criteria.map((c) => <RuleHead key={c.field + c.operator} label={fieldOf(c.field)?.label ?? c.field} rule={`${c.operator === "at_least" ? "at least" : "at most"} ${format(c.threshold, fieldOf(c.field))}`} />), "Passed"]}
        rows={results.slice(0, RESULT_LIMIT).map((r) => {
          const entry = byId.get(r.securityId)!;
          return {
            id: r.securityId,
            cells: [
              entry.security.ticker,
              ...r.results.map((x) => (
                <span key={x.criterion.field + x.criterion.operator} className={x.passed ? "text-positive" : "text-muted"}>
                  <span className="sr-only">{x.passed ? "Yes: " : "No: "}</span>
                  {value(x.value, fieldOf(x.criterion.field))}
                </span>
              )),
              `${r.passedCount} of ${r.results.length}`,
            ],
            detail: <ResultDetail entry={entry} result={r} />,
          };
        })}
      />
      <p className="mt-2.5 text-sm text-muted">
        Green passes. Tap a company for its name and what is missing.
        {results.length > RESULT_LIMIT && ` Showing the first ${RESULT_LIMIT}.`}
      </p>
    </Section>
  );
}

function ResultDetail({ entry, result }: { entry: DiscoveryEntry; result: ScreenResult }) {
  return (
    <div>
      <p className="font-semibold">{entry.security.name}</p>
      <p className="text-muted">
        {entry.security.exchangeCode}:{entry.security.ticker}, {tierLabel(entry.coverage.tier).toLowerCase()}
      </p>
      {result.results.map((x) => {
        const note = x.value.value === null ? x.value.reason : x.value.note;
        return (
          note && (
            <p key={x.criterion.field + x.criterion.operator} className="mt-1">
              {fieldOf(x.criterion.field)?.label}: {note}
            </p>
          )
        );
      })}
      <Link href={companyHref(entry.security.id)} className="inline-flex min-h-11 items-center font-semibold">
        Open company
      </Link>
    </div>
  );
}
