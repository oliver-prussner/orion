/**
 * Makes a Postgres connection string safe to parse. Supabase shows the URI with
 * the password pasted in as typed, so a password containing characters such as
 * # & , / ? @ breaks the URL. This percent-encodes the password (and only the
 * password) when it holds characters that must be encoded; a string that is
 * already valid is returned unchanged. Never logs or returns parts of the secret.
 */
const SAFE_PASSWORD = /^(?:[A-Za-z0-9\-._~!$'()*+;=]|%[0-9A-Fa-f]{2})*$/;

export function encodeDatabaseUrlPassword(url: string): string {
  const trimmed = url.trim();
  const schemeEnd = trimmed.indexOf("://");
  if (schemeEnd < 0) return trimmed;
  const rest = trimmed.slice(schemeEnd + 3);
  // The host never contains "@", so the last "@" ends the user info even if the password has one.
  const at = rest.lastIndexOf("@");
  if (at < 0) return trimmed;
  const userInfo = rest.slice(0, at);
  const colon = userInfo.indexOf(":");
  if (colon < 0) return trimmed;
  const password = userInfo.slice(colon + 1);
  if (SAFE_PASSWORD.test(password)) return trimmed;
  return `${trimmed.slice(0, schemeEnd + 3)}${userInfo.slice(0, colon)}:${encodeURIComponent(password)}${rest.slice(at)}`;
}
