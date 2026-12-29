/**
 * What a newer report says it changed, taken word for word from its summary,
 * from the sentence that starts "This version" to the end. Null when it does
 * not say. A starting point for ollie to accept or edit, never saved by itself.
 */
export function proposedChange(summary: string): string | null {
  const at = summary.search(/(?:^|(?<=[.!?]\s+))This (?:version|update|report) (?:replaces|updates|adds|also adds|corrects|changes|removes|revises)\b/);
  return at === -1 ? null : summary.slice(at).trim();
}
