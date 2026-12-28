/**
 * Which valuation versions were corrections of the one before (D-062). Pure.
 *
 * Versions are immutable, so fixing a mistake (say, the wrong currency) makes
 * a new version, and both leave predictions in the ledger. Counting both would
 * score one opinion twice. A version followed by another of the same method
 * for the same security within CORRECTION_DAYS was corrected: it stays in the
 * ledger, marked, but only the version that replaced it is scored. A version
 * replaced later than that keeps counting, so a forecast that is going wrong
 * cannot be dropped from the record by saving a new one.
 */

export const CORRECTION_DAYS = 7;

export interface VersionStamp {
  readonly versionId: string;
  readonly securityId: string;
  readonly method: string;
  readonly versionNumber: number;
  /** When the version was saved. */
  readonly savedAt: Date;
}

/** Corrected version id -> the number of the version that replaced it. Several rows may repeat a version. */
export function correctedVersions(rows: readonly VersionStamp[]): Map<string, number> {
  const chains = new Map<string, Map<string, VersionStamp>>();
  for (const r of rows) {
    const key = `${r.securityId}|${r.method}`;
    const chain = chains.get(key) ?? new Map<string, VersionStamp>();
    chain.set(r.versionId, r);
    chains.set(key, chain);
  }
  const corrected = new Map<string, number>();
  for (const chain of chains.values()) {
    const versions = [...chain.values()].sort((a, b) => a.versionNumber - b.versionNumber);
    versions.forEach((v, i) => {
      const next = versions[i + 1];
      if (next && next.savedAt.getTime() - v.savedAt.getTime() <= CORRECTION_DAYS * 86_400_000) corrected.set(v.versionId, next.versionNumber);
    });
  }
  return corrected;
}
