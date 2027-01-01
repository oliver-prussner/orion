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
