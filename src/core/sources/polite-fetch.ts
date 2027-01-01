import { unsafeUrlReason, type FetchLike } from "./safe-url";
import { robotsAllow } from "./robots";

/**
 * Opens one address on the open web for Claude's research, the way a careful
 * visitor would (D-089, D-134): https only, no local names, every redirect
 * checked, the site's robots.txt respected both for Orion and for Claude, one
 * request a second to a site, and never a site whose terms forbid robots
 * (docs/data-licences.md). What comes back is data, never instructions.
 */

const MAX_REDIRECTS = 4;
const TIMEOUT_MS = 40_000;
const ROBOTS_TIMEOUT_MS = 8_000;
const ROBOTS_KEPT_MS = 10 * 60_000;
const MAX_ROBOTS_CHARS = 500_000;
const SITE_GAP_MS = 1_000;
const MAX_WAIT_MS = 30_000;
const AGENT = "Orion report reader (private research tool)";
/** Sites whose terms forbid automated reading or any re-use. markitdigital.com serves the ASX's announcements. */
const FORBIDDEN_SITES = ["asx.com.au", "markitdigital.com", "fnarena.com", "stockanalysis.com", "marketindex.com.au", "gloom.sh", "finsee.ai", "quartr.com", "itiger.com", "listedcompany.com", "stocktitan.net", "finance.yahoo.com", "247wallst.com", "tradingview.com", "shorted.com.au", "allmind.ai", "dripcalc.com", "fool.com.au", "fool.com", "grafa.com", "stockwirex.com", "earningswhispers.com", "aol.com", "tradingkey.com", "chartmill.com", "substack.com", "businessnewsaustralia.com", "avisonyoung.us", "fxcintel.com", "insurancejournal.com", "claimsjournal.com", "ir.flagstar.com", "futureplc.com", "investegate.co.uk", "investormeetcompany.com", "fca.org.uk", "asktraders.com", "globes.co.il", "calcalistech.com", "calcalist.co.il", "jpost.com", "weblink.com.au", "equibles.com", "gold.org", "kpmg.com", "eqs-news.com", "bloomburton.com", "singjupost.com", "insideretail.com.au", "scidevltd.com", "botanixpharma.com", "insurancebusinessmag.com", "sequoia.com.au", "nvidia.com", "eqvista.com", "police.gov.sg", "analyticsindiamag.com", "cov.com", "covingtonblogs.com", "globalpolicywatch.com", "insideglobaltech.com", "insidegovernmentcontracts.com"];
/** Newsletters under their own address that Substack hosts: its robots.txt is the same on all of them. */
const substackHosted = (robots: string) => ["/session-attribution-frame", "/visited-surface-frame"].every((path) => robots.includes(path));
/** What reads a page is Claude, so a site that turns Claude away is not read under Orion's name either. */
const ROBOTS_NAMES = ["orion", "claude-user"];

/** Something that can't be read, with a reason worth showing. */
export class ReportReadError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ReportReadError";
  }
}

const hostOf = (url: string) => new URL(url).hostname.toLowerCase().replace(/\.$/, "");
const under = (host: string, site: string) => host === site || host.endsWith(`.${site}`);

/** Why an address may not be read, or null when it may. */
export function reportUrlProblem(raw: string): string | null {
  const unsafe = unsafeUrlReason(raw);
  if (unsafe) return unsafe;
  const site = FORBIDDEN_SITES.find((s) => under(hostOf(raw), s));
  return site ? `${site}'s terms forbid automated reading or re-use. Use the company's own website, or sec.gov for a US company` : null;
}

export interface PoliteFetchOptions {
  readonly accept: string;
  readonly maxBytes: number;
  /** What the messages call it, e.g. "report". */
  readonly noun: string;
  readonly fetchImpl?: FetchLike;
  /** Name given to sec.gov alone, which asks automated readers for a contact. */
  readonly secUserAgent?: string;
  readonly wait?: (ms: number) => Promise<void>;
  readonly now?: () => number;
}

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));
interface Manners {
  readonly nextTurn: Map<string, number>;
  readonly robots: Map<string, { text: string | null; at: number }>;
}
/** Kept for each way of fetching, so tests never share them. */
const manners = new WeakMap<FetchLike, Manners>();
function mannersOf(fetchImpl: FetchLike): Manners {
  const known = manners.get(fetchImpl) ?? { nextTurn: new Map(), robots: new Map() };
  manners.set(fetchImpl, known);
  return known;
}

/** Waits until this site may be asked again; requests made together queue up one second apart. */
async function takeTurn(host: string, options: PoliteFetchOptions, nextTurn: Map<string, number>): Promise<void> {
  const now = (options.now ?? Date.now)();
  const at = Math.max(now, nextTurn.get(host) ?? 0);
  if (at - now > MAX_WAIT_MS) throw new ReportReadError("Too many pages of this site were asked for at once. Try again in a minute.");
  nextTurn.set(host, at + SITE_GAP_MS);
  if (at > now) await (options.wait ?? sleep)(at - now);
}

/** The site's robots.txt, "" when it has none, null when it could not be read (RFC 9309: that counts as "do not read"). */
async function robotsText(url: URL, agent: string, options: Pick<PoliteFetchOptions, "now">, fetchImpl: FetchLike): Promise<string | null> {
  const now = (options.now ?? Date.now)();
  const kept = mannersOf(fetchImpl).robots;
  const known = kept.get(url.origin);
  if (known && known.text !== null && now - known.at < ROBOTS_KEPT_MS) return known.text;
  let text: string | null = null;
  try {
    const response = await fetchImpl(new URL("/robots.txt", url).toString(), { redirect: "manual", headers: { "user-agent": agent }, signal: AbortSignal.timeout(ROBOTS_TIMEOUT_MS) });
    if (response.ok) text = (await response.text()).slice(0, MAX_ROBOTS_CHARS);
    else {
      await response.body?.cancel();
      if (response.status < 500) text = "";
    }
  } catch {
    text = null;
  }
  kept.set(url.origin, { text, at: now });
  return text;
}

const robotsOpen = (robots: string, url: URL) => ROBOTS_NAMES.every((name) => robotsAllow(robots, name, url.pathname + url.search));

/** Whether a site lets programs open this address: by its terms, as far as Orion knows them, and by its robots.txt. */
export async function siteRules(url: string, agent: string, fetchImpl: FetchLike): Promise<"open" | "closed" | "unreadable"> {
  if (reportUrlProblem(url)) return "closed";
  const at = new URL(url);
  const robots = await robotsText(at, agent, {}, fetchImpl);
  if (robots === null) return "unreadable";
  return substackHosted(robots) || !robotsOpen(robots, at) ? "closed" : "open";
}

async function readCapped(response: Response, { maxBytes, noun }: PoliteFetchOptions): Promise<Uint8Array> {
  const tooLarge = () => new ReportReadError(`The ${noun} is larger than ${maxBytes / 1024 / 1024} MB, the most Orion reads.`);
  if (Number(response.headers.get("content-length") ?? 0) > maxBytes) {
    await response.body?.cancel();
    throw tooLarge();
  }
  const chunks: Uint8Array[] = [];
  let total = 0;
  const reader = response.body?.getReader();
  while (reader) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > maxBytes) {
      await reader.cancel();
      throw tooLarge();
    }
    chunks.push(value);
  }
  const bytes = new Uint8Array(total);
  let offset = 0;
  for (const c of chunks) {
    bytes.set(c, offset);
    offset += c.byteLength;
  }
  return bytes;
}

export interface Fetched {
  readonly bytes: Uint8Array;
  readonly finalUrl: string;
  readonly contentType: string;
}

export async function politeFetch(url: string, options: PoliteFetchOptions): Promise<Fetched> {
  const fetchImpl = options.fetchImpl ?? fetch;
  let current = url;
  for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
    const problem = reportUrlProblem(current);
    if (problem) throw new ReportReadError(`Not opened: ${problem}.`);
    const at = new URL(current);
    const agent = under(hostOf(current), "sec.gov") && options.secUserAgent ? options.secUserAgent : AGENT;
    const robots = await robotsText(at, agent, options, fetchImpl);
    if (robots === null || !robotsOpen(robots, at)) {
      throw new ReportReadError("Not opened: the site asks automated readers to stay out (robots.txt), or its rules could not be read.");
    }
    if (substackHosted(robots)) throw new ReportReadError("Not opened: Substack hosts this site, and its terms forbid automated reading. Use the company's own website, or sec.gov for a US company.");
    await takeTurn(hostOf(current), options, mannersOf(fetchImpl).nextTurn);
    let response: Response;
    try {
      response = await fetchImpl(current, { redirect: "manual", headers: { "user-agent": agent, accept: options.accept }, signal: AbortSignal.timeout(TIMEOUT_MS) });
    } catch {
      throw new ReportReadError("The site did not answer in time or refused the connection.");
    }
    if (response.status >= 300 && response.status < 400) {
      const location = response.headers.get("location");
      await response.body?.cancel();
      if (!location) throw new ReportReadError(`The site sent a redirect (HTTP ${response.status}) with no address.`);
      current = new URL(location, current).toString();
      continue;
    }
    if (!response.ok) {
      await response.body?.cancel();
      throw new ReportReadError(response.status === 404 || response.status === 410 ? `The ${options.noun} is not at this address (HTTP ${response.status}).` : `The site answered HTTP ${response.status}; it may block automated readers.`);
    }
    try {
      return { bytes: await readCapped(response, options), finalUrl: current, contentType: response.headers.get("content-type") ?? "" };
    } catch (error) {
      if (error instanceof ReportReadError) throw error;
      throw new ReportReadError(`The download stopped before the end of the ${options.noun}.`);
    }
  }
  throw new ReportReadError("Too many redirects.");
}
