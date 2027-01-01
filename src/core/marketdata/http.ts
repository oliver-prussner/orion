import { ProviderError } from "./errors";
import type { ProviderId } from "./types";

export type FetchLike = (input: string, init?: RequestInit) => Promise<Response>;

export interface HttpOptions {
  readonly fetchImpl?: FetchLike;
  readonly headers?: Record<string, string>;
  readonly timeoutMs?: number;
}

/** The body as text. */
export async function fetchProviderText(provider: ProviderId, url: string, request: string, options: HttpOptions = {}): Promise<{ contentType: string; body: string }> {
  const response = await get(provider, url, request, options);
  return { contentType: response.headers.get("content-type") ?? "", body: await bodyOf(provider, request, () => response.text()) };
}

/** The body as bytes, for a zip. */
export async function fetchProviderBytes(provider: ProviderId, url: string, request: string, options: HttpOptions = {}): Promise<{ contentType: string; body: Buffer }> {
  const response = await get(provider, url, request, options);
  return { contentType: response.headers.get("content-type") ?? "", body: Buffer.from(await bodyOf(provider, request, () => response.arrayBuffer())) };
}

/** A connection can also drop halfway through the body: the same failure as one that never opened. */
async function bodyOf<T>(provider: ProviderId, request: string, read: () => Promise<T>): Promise<T> {
  try {
    return await read();
  } catch (error) {
    throw new ProviderError(provider, "unavailable", `answer cut short: ${request}`, { cause: error });
  }
}

/**
 * GETs a provider URL and returns the response, body untouched. Maps every failure to a
 * ProviderError so callers can tell retryable problems from permanent ones.
 * `request` is the description used in error messages; it must hold no secrets.
 */
async function get(provider: ProviderId, url: string, request: string, options: HttpOptions): Promise<Response> {
  const fetchImpl = options.fetchImpl ?? fetch;
  let response: Response;
  try {
    response = await fetchImpl(url, {
      headers: options.headers,
      signal: AbortSignal.timeout(options.timeoutMs ?? 30_000),
    });
  } catch (error) {
    throw new ProviderError(provider, "unavailable", `request failed: ${request}`, { cause: error });
  }
  if (!response.ok) {
    const kind =
      response.status === 404
        ? "not_found"
        : response.status === 429
          ? "rate_limited"
          : response.status === 401 || response.status === 403
            ? "unauthorised"
            : "unavailable";
    throw new ProviderError(provider, kind, `HTTP ${response.status} for ${request}`);
  }
  return response;
}
