import { plainDate, toDecimal, type Decimal, type PlainDate } from "@/core/finance";
import { ProviderError } from "../errors";
import { fetchProviderText } from "../http";
import { SEC_PROVIDER_ID, type SecEdgarProviderOptions } from "./sec-edgar";

/**
 * Every tagged figure of one SEC filing, from the data file EDGAR makes of it
 * (`<main document>_htm.xml`). Unlike the company facts service it keeps
 * figures split by share class, kind of warrant or loan, which is where a
 * company's true share count hides. Free, no key, public domain.
 */
export interface SecInstanceFact {
  /** The tag without its prefix, such as "EntityCommonStockSharesOutstanding". */
  readonly concept: string;
  /** A tag the company made up itself. */
  readonly own: boolean;
  readonly value: Decimal;
  /** "shares", "USD", "USD/shares", "pure"; null when the file gives none. */
  readonly unit: string | null;
  /** Null for a figure at one moment. */
  readonly from: PlainDate | null;
  readonly to: PlainDate;
  /** What the figure is split by: the members' names without prefix, such as "CommonClassAMember". Empty for the whole company. */
  readonly members: readonly string[];
}

/** The data file of a filing's main document. */
export function secInstanceUrl(documentUrl: string): string | null {
  return /^https:\/\/www\.sec\.gov\/Archives\/edgar\/data\/.+\.htm$/.test(documentUrl) ? documentUrl.replace(/\.htm$/, "_htm.xml") : null;
}

const bare = (name: string) => name.slice(name.indexOf(":") + 1).trim();
const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;

/** The numeric figures in a data file. Text, dates and empty figures are left out. */
export function parseSecInstance(body: string): SecInstanceFact[] {
  if (!/<(?:\w+:)?xbrl[\s>]/.test(body)) throw new ProviderError(SEC_PROVIDER_ID, "invalid_response", "not an XBRL data file");
  const contexts = new Map<string, { from: PlainDate | null; to: PlainDate; members: string[] }>();
  for (const [, id, inner] of body.matchAll(/<(?:xbrli:)?context\b[^>]*\bid="([^"]+)"[^>]*>([\s\S]*?)<\/(?:xbrli:)?context>/g)) {
    const at = (tag: string) => new RegExp(`<(?:xbrli:)?${tag}>\\s*(\\d{4}-\\d{2}-\\d{2})`).exec(inner!)?.[1];
    const to = at("instant") ?? at("endDate");
    if (!to || !ISO_DATE.test(to)) continue;
    const start = at("startDate");
    contexts.set(id!, { from: start ? plainDate(start) : null, to: plainDate(to), members: [...inner!.matchAll(/<xbrldi:explicitMember\b[^>]*>([^<]+)</g)].map((m) => bare(m[1]!)) });
  }
  const units = new Map<string, string>();
  for (const [, id, inner] of body.matchAll(/<(?:xbrli:)?unit\b[^>]*\bid="([^"]+)"[^>]*>([\s\S]*?)<\/(?:xbrli:)?unit>/g)) units.set(id!, [...inner!.matchAll(/<(?:xbrli:)?measure>([^<]+)</g)].map((m) => bare(m[1]!)).join("/"));
  const facts: SecInstanceFact[] = [];
  for (const [, prefix, concept, attributes, text] of body.matchAll(/<([\w-]+):(\w+)\b([^>]*\bcontextRef="[^>]*)>([^<]*)</g)) {
    const context = contexts.get(/\bcontextRef="([^"]+)"/.exec(attributes!)?.[1] ?? "");
    const unit = /\bunitRef="([^"]+)"/.exec(attributes!)?.[1];
    const value = text!.trim();
    if (!context || !unit || !/^[+-]?\d+(\.\d+)?$/.test(value)) continue;
    facts.push({ concept: concept!, own: !/^(us-gaap|dei|srt|ifrs-full|ecd|cyd)$/.test(prefix!), value: toDecimal(value), unit: units.get(unit) ?? null, ...context });
  }
  return facts;
}

/** Reads a filing's figures. The files run to megabytes and stay available at SEC, so they are not kept. */
export async function fetchSecInstance(options: Pick<SecEdgarProviderOptions, "userAgent" | "fetchImpl">, documentUrl: string): Promise<SecInstanceFact[]> {
  const url = secInstanceUrl(documentUrl);
  if (!url) throw new ProviderError(SEC_PROVIDER_ID, "unsupported", "not a filing with a data file");
  const { body } = await fetchProviderText(SEC_PROVIDER_ID, url, `GET ${url.replace("https://", "")}`, { fetchImpl: options.fetchImpl, timeoutMs: 60_000, headers: { "User-Agent": options.userAgent, Accept: "application/xml" } });
  return parseSecInstance(body);
}
