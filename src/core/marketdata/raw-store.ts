import { sha256Hex } from "@/lib/sha256";
import { ProviderError } from "./errors";
import type { Licence, ProviderId, ProviderResult, RawResponse } from "./types";

/** A provider response as kept in the raw-response store. */
export interface StoredRawResponse extends RawResponse {
  readonly provider: ProviderId;
  readonly requestKey: string;
  readonly licence: Licence;
  readonly retrievedAt: Date;
  readonly bodySha256: string;
}

export type NewRawResponse = Omit<StoredRawResponse, "bodySha256">;

/**
 * Where raw provider responses are kept. The database implementation lives in
 * src/core/db; an in-memory one below serves tests.
 */
export interface RawResponseStore {
  /** Keeps the response; a body identical to the latest one for the same request is not stored twice. */
  save(entry: NewRawResponse): Promise<StoredRawResponse>;
  /** Most recent response for the request retrieved at or after `notBefore`, if any. */
  findLatest(provider: ProviderId, requestKey: string, notBefore: Date): Promise<StoredRawResponse | null>;
}

export class InMemoryRawResponseStore implements RawResponseStore {
  readonly entries: StoredRawResponse[] = [];

  /** Like the database store: an identical body to the latest for the request is not kept twice. */
  async save(entry: NewRawResponse): Promise<StoredRawResponse> {
    const stored = { ...entry, bodySha256: await sha256Hex(entry.body) };
    const latest = this.entries
      .filter((e) => e.provider === entry.provider && e.requestKey === entry.requestKey)
      .reduce<StoredRawResponse | undefined>((a, e) => (!a || e.retrievedAt > a.retrievedAt ? e : a), undefined);
    if (latest && latest.body === entry.body && latest.contentType === entry.contentType && latest.licence === entry.licence && entry.retrievedAt >= latest.retrievedAt) {
      this.entries[this.entries.indexOf(latest)] = stored;
      return stored;
    }
    this.entries.push(stored);
    return stored;
  }

  async findLatest(provider: ProviderId, requestKey: string, notBefore: Date) {
    const matches = this.entries
      .filter((e) => e.provider === provider && e.requestKey === requestKey && e.retrievedAt >= notBefore)
      .toSorted((a, b) => b.retrievedAt.getTime() - a.retrievedAt.getTime());
    return matches[0] ?? null;
  }
}

export interface RawFirstCall<T> {
  readonly provider: ProviderId;
  readonly licence: Licence;
  /** Stable key identifying the request, used for caching. */
  readonly requestKey: string;
  /** Description of the request without secrets. */
  readonly request: string;
  /** Reuse a stored response younger than this. 0 always fetches. */
  readonly maxAgeMs: number;
  readonly store: RawResponseStore;
  /** Calls the provider and returns its body untouched. */
  readonly fetchRaw: () => Promise<{ contentType: string; body: string }>;
  /** Turns a raw body into validated data; must throw on anything unexpected. */
  readonly parse: (raw: RawResponse) => T;
  readonly now?: () => Date;
}

/**
 * The raw-first, read-through cache every real adapter uses (ARCHITECTURE §6):
 * 1. If a fresh enough response is stored, parse that instead of calling the provider.
 * 2. Otherwise call the provider and store the body exactly as received *before*
 *    parsing, so a response that fails to parse is still kept for diagnosis.
 * 3. Parse and return the data with its provenance.
 */
export async function fetchRawFirst<T>(call: RawFirstCall<T>): Promise<ProviderResult<T> & { fromCache: boolean }> {
  const now = call.now ?? (() => new Date());
  if (call.maxAgeMs < 0) throw new RangeError("maxAgeMs must not be negative");

  if (call.maxAgeMs > 0) {
    const cached = await call.store.findLatest(call.provider, call.requestKey, new Date(now().getTime() - call.maxAgeMs));
    if (cached) {
      return {
        data: parseOrFail(call, cached),
        provider: cached.provider,
        licence: cached.licence,
        retrievedAt: cached.retrievedAt,
        raw: { request: cached.request, contentType: cached.contentType, body: cached.body },
        fromCache: true,
      };
    }
  }

  const response = await call.fetchRaw();
  const stored = await call.store.save({
    provider: call.provider,
    requestKey: call.requestKey,
    request: call.request,
    contentType: response.contentType,
    body: response.body,
    licence: call.licence,
    retrievedAt: now(),
  });
  return {
    data: parseOrFail(call, stored),
    provider: stored.provider,
    licence: stored.licence,
    retrievedAt: stored.retrievedAt,
    raw: { request: stored.request, contentType: stored.contentType, body: stored.body },
    fromCache: false,
  };
}

function parseOrFail<T>(call: RawFirstCall<T>, raw: RawResponse): T {
  try {
    return call.parse(raw);
  } catch (error) {
    if (error instanceof ProviderError) throw error;
    throw new ProviderError(call.provider, "invalid_response", `could not parse response to ${call.request}`, { cause: error });
  }
}
