/**
 * Checks the scheduler's bearer token. Vercel Cron sends
 * "Authorization: Bearer <CRON_SECRET>". Compares in constant time so the secret
 * cannot be guessed from response timing. A missing secret is a configuration
 * error, never an open door.
 */
export function isAuthorisedCronRequest(authorization: string | null, secret: string | undefined): boolean {
  if (!secret || secret.length < 32) {
    throw new Error("CRON_SECRET is missing or shorter than 32 characters; refusing to run jobs.");
  }
  const expected = new TextEncoder().encode(`Bearer ${secret}`);
  const given = new TextEncoder().encode(authorization ?? "");
  let diff = expected.length ^ given.length;
  for (let i = 0; i < expected.length; i++) diff |= expected[i]! ^ (given[i] ?? 0);
  return diff === 0;
}
