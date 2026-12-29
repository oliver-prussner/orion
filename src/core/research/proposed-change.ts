/**
 * What a newer report says it changed, taken word for word from its summary,
 * from the sentence that starts "This version" to the end. Null when it does
 * not say. A starting point for ollie to accept or edit, never saved by itself.
 */
export function proposedChange(summary: string): string | null {
  const at = summary.search(/(?:^|(?<=[.!?]\s+))This (?:version|update|report) (?:only |also )?(?:replaces|updates|adds|corrects|changes|removes|revises)\b/);
  return at === -1 ? null : summary.slice(at).trim();
}

/** The most a publishing note holds. */
const MAX_NOTE = 4000;

/**
 * What changed since the last version ollie accepted (D-125). ollie may skip
 * several drafts, and each says only what it changed from the one before, so
 * this puts them together, newest first. A version that does not say gives
 * its whole summary instead. Null when nothing was accepted before.
 */
export function changesSinceAccepted(
  versions: readonly { readonly versionNumber: number; readonly status: string; readonly summary: string }[],
  /** The draft to be accepted. */
  versionNumber: number,
): string | null {
  const accepted = versions.filter((v) => v.status === "published" && v.versionNumber < versionNumber).map((v) => v.versionNumber);
  if (accepted.length === 0) return null;
  const since = versions.filter((v) => v.versionNumber > Math.max(...accepted) && v.versionNumber <= versionNumber).sort((a, b) => b.versionNumber - a.versionNumber);
  const words = (v: (typeof since)[number]) => proposedChange(v.summary) ?? `Its summary now says: ${v.summary}`;
  if (since.length === 1) return words(since[0]!).slice(0, MAX_NOTE);
  const note = since.map((v) => `Version ${v.versionNumber}: ${words(v)}`).join("\n\n");
  return note.length <= MAX_NOTE ? note : `${note.slice(0, MAX_NOTE - 1)}…`;
}
