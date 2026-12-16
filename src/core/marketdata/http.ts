import { ProviderError } from "./errors";
import type { ProviderId } from "./types";

export type FetchLike = (input: string, init?: RequestInit) => Promise<Response>;

export interface HttpOptions {
  readonly fetchImpl?: FetchLike;
  readonly headers?: Record<string, string>;
  readonly timeoutMs?: number;
}

/**
 * GETs a provider URL and returns the body untouched. Maps every failure to a
 * ProviderError so callers can tell retryable problems from permanent ones.
 * `request` is the description used in error messages; it must hold no secrets.
 */
export async function fetchProviderText(
  provider: ProviderId,
  url: string,
  request: string,
  options: HttpOptions = {},
): Promise<{ contentType: string; body: string }> {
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
  return { contentType: response.headers.get("content-type") ?? "", body: await response.text() };
}
