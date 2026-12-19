import { sha256Hex } from "@/lib/sha256";

/**
 * Fetches a cited source URL to see that it is there and what it is (review
 * finding I1). Free: one GET per source, capped in time and size. It records
 * facts about the response; it never trusts or follows the content.
 *
 * Safety: https only, no IP literals or local names, redirects followed by
 * hand (at most three) with the same checks on each hop, so a source cannot
 * point Orion's server at its own network.
 */

export const MAX_SOURCE_BYTES = 5 * 1024 * 1024;
export const SOURCE_TIMEOUT_MS = 8_000;
const MAX_REDIRECTS = 3;

export type SourceCheckOutcome = "reachable" | "not_found" | "unreachable" | "refused" | "wrong_type";

export interface SourceCheck {
  readonly outcome: SourceCheckOutcome;
  readonly httpStatus: number | null;
  readonly finalUrl: string | null;
  readonly contentType: string | null;
  readonly bytesRead: number;
  /** SHA-256 of the bytes read; of the first MAX_SOURCE_BYTES when truncated. */
  readonly sha256: string | null;
  readonly truncated: boolean;
  /** Plain-language reason, shown beside the source. */
  readonly note: string;
  /** Text of an HTML or plain-text page, for excerpt matching; null otherwise. Not stored. */
  readonly text: string | null;
}

export type FetchLike = (input: string, init?: RequestInit) => Promise<Response>;

/** Why a URL may not be fetched, or null when it may. */
export function unsafeUrlReason(raw: string): string | null {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return "not a valid address";
  }
  if (url.protocol !== "https:") return "only https addresses are checked";
  if (url.username || url.password) return "addresses with a user name are not checked";
  if (url.port && url.port !== "443") return "addresses on other ports are not checked";
  const host = url.hostname.toLowerCase();
  if (/^\[.*\]$/.test(host) || /^\d+(\.\d+){3}$/.test(host) || /^\d+$/.test(host)) return "IP addresses are not checked";
  if (!host.includes(".") || /(^|\.)(localhost|local|internal|intranet|lan|home|corp)$/.test(host)) return "local addresses are not checked";
  return null;
}

const result = (outcome: SourceCheckOutcome, note: string, extra: Partial<SourceCheck> = {}): SourceCheck => ({
  outcome,
  httpStatus: null,
  finalUrl: null,
  contentType: null,
  bytesRead: 0,
  sha256: null,
  truncated: false,
  text: null,
  note,
  ...extra,
});

async function readCapped(response: Response): Promise<{ bytes: Uint8Array; truncated: boolean }> {
  if (!response.body) return { bytes: new Uint8Array(), truncated: false };
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  let truncated = false;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    const room = MAX_SOURCE_BYTES - total;
    if (value.byteLength > room) {
      chunks.push(value.subarray(0, room));
      total += room;
      truncated = true;
      await reader.cancel();
      break;
    }
    chunks.push(value);
    total += value.byteLength;
  }
  const bytes = new Uint8Array(total);
  let offset = 0;
  for (const c of chunks) {
    bytes.set(c, offset);
    offset += c.byteLength;
  }
  return { bytes, truncated };
}

/** Text of an HTML page without tags, scripts and styles, whitespace collapsed. */
export function pageText(html: string): string {
  return html
    .replace(/<(script|style|noscript)[\s\S]*?<\/\1>/gi, " ")
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&#39;|&rsquo;|&lsquo;/g, "'")
    .replace(/&quot;|&ldquo;|&rdquo;/g, '"')
    .replace(/\s+/g, " ")
    .trim();
}

const normalise = (s: string) =>
  s
    .toLowerCase()
    .replace(/[‘’]/g, "'")
    .replace(/[“”]/g, '"')
    .replace(/[–—]/g, "-")
    .replace(/\s+/g, " ")
    .trim();

/** True when the excerpt appears in the text, ignoring case, quotes, dashes and spacing. */
export function excerptFound(text: string, excerpt: string): boolean {
  const needle = normalise(excerpt);
  return needle.length > 0 && normalise(text).includes(needle);
}

export async function checkSourceUrl(url: string, fetchImpl: FetchLike = fetch): Promise<SourceCheck> {
  let current = url;
  for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
    const unsafe = unsafeUrlReason(current);
    if (unsafe) return result("refused", `Not fetched: ${unsafe}.`, { finalUrl: current });
    let response: Response;
    try {
      response = await fetchImpl(current, {
        redirect: "manual",
        headers: { "user-agent": "Orion source check (private research tool)", accept: "text/html,application/pdf,text/plain;q=0.9,*/*;q=0.5" },
        signal: AbortSignal.timeout(SOURCE_TIMEOUT_MS),
      });
    } catch {
      return result("unreachable", "The site did not answer in time or refused the connection.", { finalUrl: current });
    }
    if (response.status >= 300 && response.status < 400) {
      const location = response.headers.get("location");
      await response.body?.cancel();
      if (!location) return result("unreachable", `Redirect (HTTP ${response.status}) with no address.`, { httpStatus: response.status, finalUrl: current });
      current = new URL(location, current).toString();
      continue;
    }
    const contentType = (response.headers.get("content-type") ?? "").split(";")[0]!.trim().toLowerCase() || null;
    if (response.status === 404 || response.status === 410) {
      await response.body?.cancel();
      return result("not_found", `The page is gone (HTTP ${response.status}).`, { httpStatus: response.status, finalUrl: current, contentType });
    }
    if (!response.ok) {
      await response.body?.cancel();
      return result("unreachable", `The site answered HTTP ${response.status}; it may block automated checks. Open it yourself.`, {
        httpStatus: response.status,
        finalUrl: current,
        contentType,
      });
    }
    const { bytes, truncated } = await readCapped(response);
    const sha256 = await sha256Hex(bytes);
    const looksPdf = new TextDecoder().decode(bytes.subarray(0, 5)) === "%PDF-";
    const base = { httpStatus: response.status, finalUrl: current, contentType, bytesRead: bytes.byteLength, sha256, truncated };
    const wantsPdf = /\.pdf($|\?)/i.test(new URL(url).pathname + new URL(url).search);
    if (wantsPdf && !looksPdf) {
      return result("wrong_type", "The address looks like a PDF but returned a web page; the document may have moved.", base);
    }
    const isText = contentType === "text/html" || contentType === "text/plain" || contentType === "application/xhtml+xml";
    const text = isText ? (contentType === "text/plain" ? new TextDecoder().decode(bytes) : pageText(new TextDecoder().decode(bytes))) : null;
    const kind = looksPdf ? "PDF" : isText ? "web page" : (contentType ?? "file");
    const size = bytes.byteLength >= 1024 * 1024 ? `${(bytes.byteLength / 1024 / 1024).toFixed(1)} MB` : `${Math.max(1, Math.round(bytes.byteLength / 1024))} KB`;
    return result("reachable", `Reachable: ${kind}, ${truncated ? "more than " : ""}${size}.`, { ...base, text });
  }
  return result("unreachable", "Too many redirects.", { finalUrl: current });
}
