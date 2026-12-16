import type { ProviderId } from "./types";

/**
 * Why a provider call failed. Adapters must map every failure to one of these,
 * so callers can decide whether to retry (rate_limited, unavailable) or not.
 */
export type ProviderErrorKind =
  | "not_found"
  | "rate_limited"
  | "unauthorised"
  | "invalid_response"
  | "unavailable"
  | "unsupported";

export class ProviderError extends Error {
  readonly retryable: boolean;

  constructor(
    readonly provider: ProviderId,
    readonly kind: ProviderErrorKind,
    message: string,
    options?: { cause?: unknown },
  ) {
    super(`[${provider}] ${kind}: ${message}`, options);
    this.name = "ProviderError";
    this.retryable = kind === "rate_limited" || kind === "unavailable";
  }
}
