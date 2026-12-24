import { z } from "zod";
import { ProviderError } from "@/core/marketdata/errors";
import { fetchProviderText, type FetchLike } from "@/core/marketdata/http";

/**
 * Western Australia's register of mining tenements (Department of Energy,
 * Mines, Industry Regulation and Safety, dataset DMIRS-003), read from the
 * state's public map service (SLIP), free and keyless, CC BY 4.0. Early-signal
 * source: a mining lease applied for or granted is a step from exploring to
 * mining, and one that dies (surrendered or forfeited) can mean a project is
 * dropped. The register often shows these before the company says much.
 *
 * Layout checked with the provider evaluation (part "au-registers", 25 Dec 2026):
 * live and pending titles are layer 3 (`tenstatus` LIVE or PENDING, holders in
 * `holder1` to `holder9`); an application has no grant yet, which the register
 * writes as the year 3000, and its `startdate` is the day it was lodged. Dates
 * are UTC midnights in milliseconds. Dead titles are layer 15 (`holdername`,
 * `deathreason`, `enddate`).
 *
 * Only company holders are kept: a private prospector's name is personal
 * information and never matches a listed company anyway.
 */
export const WA_TENEMENTS_PROVIDER_ID = "wa-tenements";
export const WA_TENEMENTS_BASE_URL = "https://public-services.slip.wa.gov.au/public/rest/services/SLIP_Public_Services/Industry_and_Mining/MapServer";
export const WA_TENEMENTS_ATTRIBUTION =
  "Source: Mining Tenements (DMIRS-003), Department of Energy, Mines, Industry Regulation and Safety, Western Australia, CC BY 4.0; retrieved on the date shown.";

const P = WA_TENEMENTS_PROVIDER_ID;
const LIVE_LAYER = 3;
const DEAD_LAYER = 15;
/** Most features one request asks for; the service may return fewer and says so. */
export const TENEMENTS_PAGE_SIZE = 1000;

/**
 * Title types that mark a step towards mining. Exploration and prospecting
 * licences are left out: thousands change each year and few move a share.
 */
export const MINING_STAGE_TYPES = ["MINING LEASE", "GENERAL PURPOSE LEASE", "RETENTION LICENCE"] as const;

/** Grants dated after this are the register's "not granted yet" placeholder (the year 3000). */
const NO_DATE_AFTER = Date.UTC(2900, 0, 1);

const Holder = z.string().max(500).nullable().optional();
const Millis = z.number().int().nullable().optional();

const LiveFeature = z.object({
  attributes: z.object({
    tenid: z.string().max(40),
    fmt_tenid: z.string().max(40).nullable().optional(),
    type: z.string().max(80),
    tenstatus: z.string().max(20),
    holdercnt: z.number().int().nonnegative().nullable().optional(),
    holder1: Holder,
    holder2: Holder,
    holder3: Holder,
    holder4: Holder,
    holder5: Holder,
    holder6: Holder,
    holder7: Holder,
    holder8: Holder,
    holder9: Holder,
    grantdate: Millis,
    startdate: Millis,
    enddate: Millis,
    extract_da: Millis,
  }),
});

const DeadFeature = z.object({
  attributes: z.object({
    tenid: z.string().max(40),
    fmt_tenid: z.string().max(40).nullable().optional(),
    type: z.string().max(80),
    deathreason: z.string().max(200).nullable().optional(),
    holdername: Holder,
    startdate: Millis,
    enddate: Millis,
    extract_date: Millis,
  }),
});

const Page = <T extends z.ZodType>(feature: T) =>
  z.object({
    features: z.array(feature).max(5000),
    exceededTransferLimit: z.boolean().optional(),
  });

const ServiceError = z.object({ error: z.object({ code: z.number().optional(), message: z.string().max(1000).optional() }) });

export type TenementStatus = "live" | "pending" | "dead";

/** One title as Orion keeps it. Dates are YYYY-MM-DD (UTC, as the register writes them). */
export interface TenementRecord {
  /** The register's id without padding, e.g. "M 38/1338". */
  readonly tenementId: string;
  readonly type: string;
  readonly status: TenementStatus;
  /** Company holders only (see the module note). */
  readonly holders: readonly string[];
  /** Day lodged (applications) or the title's start. */
  readonly startedOn: string | null;
  readonly grantedOn: string | null;
  /** Expiry for a live title, the day it died for a dead one. */
  readonly endedOn: string | null;
  readonly deathReason: string | null;
  /** When the department extracted the record. */
  readonly extractedOn: string | null;
}

export interface TenementsPage {
  readonly tenements: TenementRecord[];
  /** True when the service holds more than it returned: ask again with a larger offset. */
  readonly more: boolean;
  readonly raw: string;
  readonly url: string;
}

const COMPANY = /\b(LTD|LIMITED|PTY|PLC|INC|INCORPORATED|CORP|CORPORATION|NL|LLC|LP|TRUST|CO|COMPANY)\b/i;

/** A holder name, kept only when it reads as a company. */
export function companyHolder(name: string | null | undefined): string | null {
  const trimmed = name?.trim() ?? "";
  return trimmed !== "" && COMPANY.test(trimmed) ? trimmed : null;
}

const day = (ms: number | null | undefined): string | null => (ms === null || ms === undefined || ms >= NO_DATE_AFTER ? null : new Date(ms).toISOString().slice(0, 10));

const tenementLabel = (fmt: string | null | undefined, id: string) => (fmt?.trim() || id.trim()).replace(/\s+/g, " ");

function liveRecord(a: z.infer<typeof LiveFeature>["attributes"]): TenementRecord {
  const names = [a.holder1, a.holder2, a.holder3, a.holder4, a.holder5, a.holder6, a.holder7, a.holder8, a.holder9].map(companyHolder).filter((n): n is string => n !== null);
  const status = a.tenstatus.trim().toUpperCase();
  return {
    tenementId: tenementLabel(a.fmt_tenid, a.tenid),
    type: a.type.trim().toUpperCase(),
    status: status === "PENDING" ? "pending" : "live",
    holders: [...new Set(names)],
    startedOn: day(a.startdate),
    grantedOn: day(a.grantdate),
    endedOn: day(a.enddate),
    deathReason: null,
    extractedOn: day(a.extract_da),
  };
}

function deadRecord(a: z.infer<typeof DeadFeature>["attributes"]): TenementRecord {
  const holder = companyHolder(a.holdername);
  return {
    tenementId: tenementLabel(a.fmt_tenid, a.tenid),
    type: a.type.trim().toUpperCase(),
    status: "dead",
    holders: holder ? [holder] : [],
    startedOn: day(a.startdate),
    grantedOn: null,
    endedOn: day(a.enddate),
    deathReason: a.deathreason?.trim() || null,
    extractedOn: day(a.extract_date),
  };
}

const LIVE_FIELDS = "tenid,fmt_tenid,type,tenstatus,holdercnt,holder1,holder2,holder3,holder4,holder5,holder6,holder7,holder8,holder9,grantdate,startdate,enddate,extract_da";
const DEAD_FIELDS = "tenid,fmt_tenid,type,deathreason,holdername,startdate,enddate,extract_date";

export type TenementQuery =
  /** Titles granted on or after `since`. */
  | { readonly kind: "granted"; readonly since: string; readonly offset?: number }
  /** Applications lodged on or after `since`, not yet decided. */
  | { readonly kind: "applied"; readonly since: string; readonly offset?: number }
  /** Titles that died on or after `since`. */
  | { readonly kind: "dead"; readonly since: string; readonly offset?: number };

const isoOnly = (iso: string) => {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(iso)) throw new ProviderError(P, "unsupported", "dates must be YYYY-MM-DD");
  return iso;
};

const typeList = `type IN (${MINING_STAGE_TYPES.map((t) => `'${t}'`).join(", ")})`;

/** The request URL. Exported for tests; holds no secret. */
export function tenementsUrl(q: TenementQuery): string {
  const since = isoOnly(q.since);
  const where =
    q.kind === "granted"
      ? `${typeList} AND tenstatus = 'LIVE' AND grantdate >= DATE '${since}' AND grantdate < DATE '2900-01-01'`
      : q.kind === "applied"
        ? `${typeList} AND tenstatus = 'PENDING' AND startdate >= DATE '${since}'`
        : `${typeList} AND enddate >= DATE '${since}'`;
  const layer = q.kind === "dead" ? DEAD_LAYER : LIVE_LAYER;
  const params = new URLSearchParams({
    where,
    outFields: q.kind === "dead" ? DEAD_FIELDS : LIVE_FIELDS,
    orderByFields: q.kind === "granted" ? "grantdate ASC" : q.kind === "applied" ? "startdate ASC" : "enddate ASC",
    resultOffset: String(Math.max(q.offset ?? 0, 0)),
    resultRecordCount: String(TENEMENTS_PAGE_SIZE),
    returnGeometry: "false",
    f: "json",
  });
  return `${WA_TENEMENTS_BASE_URL}/${layer}/query?${params.toString()}`;
}

/** Parses one page. Every problem, including an error the service reports with status 200, becomes a ProviderError. */
export function parseTenementsPage(raw: string, url: string, kind: TenementQuery["kind"]): TenementsPage {
  let json: unknown;
  try {
    json = JSON.parse(raw);
  } catch (error) {
    throw new ProviderError(P, "invalid_response", "tenements: body is not JSON", { cause: error });
  }
  const failed = ServiceError.safeParse(json);
  if (failed.success) throw new ProviderError(P, "invalid_response", `tenements: service error ${failed.data.error.code ?? ""} ${failed.data.error.message ?? ""}`.trim());
  if (kind === "dead") {
    const parsed = Page(DeadFeature).safeParse(json);
    if (!parsed.success) throw shapeError(parsed.error);
    return { tenements: parsed.data.features.map((f) => deadRecord(f.attributes)), more: parsed.data.exceededTransferLimit === true, raw, url };
  }
  const parsed = Page(LiveFeature).safeParse(json);
  if (!parsed.success) throw shapeError(parsed.error);
  return { tenements: parsed.data.features.map((f) => liveRecord(f.attributes)), more: parsed.data.exceededTransferLimit === true, raw, url };
}

function shapeError(error: z.ZodError): ProviderError {
  const issue = error.issues[0];
  return new ProviderError(P, "invalid_response", `tenements: ${issue ? `${issue.path.join(".")} ${issue.message}` : "unexpected shape"}`);
}

/** Fetches one page. */
export async function fetchTenements(q: TenementQuery, fetchImpl: FetchLike = fetch): Promise<TenementsPage> {
  const url = tenementsUrl(q);
  const { body } = await fetchProviderText(P, url, `tenements ${q.kind} since ${q.since}`, {
    fetchImpl,
    headers: { Accept: "application/json", "User-Agent": "Orion (private, non-commercial research tool)" },
  });
  return parseTenementsPage(body, url, q.kind);
}

export type TenementChangeKind = "mining_lease_applied" | "mining_lease_granted" | "mining_lease_ended";

export interface TenementChange {
  readonly kind: TenementChangeKind;
  readonly tenementId: string;
  readonly type: string;
  readonly holders: readonly string[];
  /** The day the change happened on the register. */
  readonly on: string;
  /** Which way it may push the holder's shares. Unknown when it depends on why. */
  readonly lean: "positive" | "negative" | "unknown";
  /** Why an ended title ended, as the register gives it; null otherwise. */
  readonly reason: string | null;
  readonly title: string;
}

const typeWords = (type: string) => type.toLowerCase();

/**
 * The changes on `since` or later worth an event, one per title. A grant or
 * application of a mining-stage title leans positive (a step towards mining);
 * a title that died leans negative unless it was merged into another, which
 * is paperwork. Titles with no company holder are left out.
 */
export function tenementChanges(records: readonly TenementRecord[], since: string): TenementChange[] {
  const out: TenementChange[] = [];
  const seen = new Set<string>();
  for (const r of records) {
    if (r.holders.length === 0 || !(MINING_STAGE_TYPES as readonly string[]).includes(r.type)) continue;
    const who = r.holders.join(", ");
    let change: TenementChange | null = null;
    if (r.status === "pending" && r.startedOn && r.startedOn >= since) {
      change = { kind: "mining_lease_applied", tenementId: r.tenementId, type: r.type, holders: r.holders, on: r.startedOn, lean: "positive", reason: null, title: `${who} applied for ${typeWords(r.type)} ${r.tenementId} (WA)` };
    } else if (r.status === "live" && r.grantedOn && r.grantedOn >= since) {
      change = { kind: "mining_lease_granted", tenementId: r.tenementId, type: r.type, holders: r.holders, on: r.grantedOn, lean: "positive", reason: null, title: `${typeWords(r.type)} ${r.tenementId} granted to ${who} (WA)` };
    } else if (r.status === "dead" && r.endedOn && r.endedOn >= since) {
      const reason = r.deathReason ?? "unknown reason";
      const paperwork = /amalgamat|conver/i.test(reason);
      if (!paperwork)
        change = { kind: "mining_lease_ended", tenementId: r.tenementId, type: r.type, holders: r.holders, on: r.endedOn, lean: /surrender|forfeit|refus|withdraw|expir/i.test(reason) ? "negative" : "unknown", reason: r.deathReason, title: `${typeWords(r.type)} ${r.tenementId} held by ${who} ended: ${reason.toLowerCase()} (WA)` };
    }
    const key = change ? `${change.kind}:${change.tenementId}` : "";
    if (change && !seen.has(key)) {
      seen.add(key);
      out.push(change);
    }
  }
  return out.sort((a, b) => a.on.localeCompare(b.on) || a.tenementId.localeCompare(b.tenementId));
}

/** The register's dataset page, for event links (the department has no stable page per title). */
export const WA_TENEMENTS_DATASET_URL = "https://catalogue.data.wa.gov.au/dataset/mining-tenements-dmirs-003";
