import { readPillars, type ThesisPillar } from "./structure";

/**
 * Turns an open point from a bull/bear/judge debate (issue #235) into a thesis
 * pillar whose kill criterion is the judge's suggestion. Pure: returns the new
 * pillar list for the next thesis version, or the reason it cannot.
 */
export const MAX_PILLARS = 6;

export type AdoptResult = { ok: true; pillars: ThesisPillar[] } | { ok: false; reason: string };

export function withDebateKillCriterion(current: unknown, point: { argumentTitle: string; killCriterion: string }): AdoptResult {
  const pillars = readPillars(current);
  const killCriteria = point.killCriterion.trim();
  if (!killCriteria) return { ok: false, reason: "This point has no suggested kill criterion." };
  if (pillars.some((p) => p.killCriteria.trim() === killCriteria)) return { ok: false, reason: "The current thesis already has this kill criterion." };
  if (pillars.length >= MAX_PILLARS) return { ok: false, reason: `The current thesis already has ${MAX_PILLARS} pillars. Edit it to make room first.` };
  const title = `Bear point: ${point.argumentTitle.trim()}`.slice(0, 200);
  return { ok: true, pillars: [...pillars, { title, killCriteria: killCriteria.slice(0, 2000), indicators: [] }] };
}
