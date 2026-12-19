/**
 * Themes for discovery (issue #203, PRODUCT_SPEC §16): an emerging industry or
 * trend with its member companies and the evidence for each. Themes are
 * entities of kind "theme" in the relationship map (PR 217); a company is a
 * member through a current link to the theme. Pure, so it is tested alone.
 */

export interface ThemeLink {
  readonly from: { readonly kind: string; readonly id: string; readonly label: string };
  readonly to: { readonly kind: string; readonly id: string; readonly label: string };
  readonly validTo: string | null;
  readonly source: { readonly title: string } | null;
}

export interface ThemeMember {
  readonly securityId: string;
  readonly label: string;
  /** Titles of the sources behind this company's links to the theme; empty when none is recorded. */
  readonly sources: readonly string[];
}

export interface ThemeSummary {
  readonly members: readonly ThemeMember[];
  /** Members with no source on any current link: claims still to evidence. */
  readonly unsourced: number;
}

/** Current member companies of a theme, from its links, sorted by label. A link ended on or before `today` no longer counts. */
export function themeMembers(themeId: string, links: readonly ThemeLink[], today: string): ThemeSummary {
  const byId = new Map<string, { label: string; sources: Set<string> }>();
  for (const l of links) {
    if (l.validTo !== null && l.validTo <= today) continue;
    const other = l.to.kind === "theme" && l.to.id === themeId ? l.from : l.from.kind === "theme" && l.from.id === themeId ? l.to : null;
    if (!other || other.kind !== "security") continue;
    const m = byId.get(other.id) ?? { label: other.label, sources: new Set<string>() };
    if (l.source) m.sources.add(l.source.title);
    byId.set(other.id, m);
  }
  const members = [...byId.entries()]
    .map(([securityId, m]) => ({ securityId, label: m.label, sources: [...m.sources].sort() }))
    .sort((a, b) => a.label.localeCompare(b.label));
  return { members, unsourced: members.filter((m) => m.sources.length === 0).length };
}
