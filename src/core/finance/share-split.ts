import type { Decimal } from "./decimal";
import type { ReportedPeriod } from "./ratios";

/** From half as many shares again (a 3-for-2 split), or a third fewer (a 2-for-3 consolidation). */
const JUMP_UP = "1.5";
const JUMP_DOWN = "0.67";
/** Money raised or handed back has to be at least this share of what the new share count would suggest. */
const PAID_FOR = "0.25";

/**
 * True when the share count jumped from one year to the next and no money moved
 * to explain it: a split or a consolidation, which changes nothing about the
 * business. SEC accounts restate only the years in the newest report, so the
 * stored years before it keep the old count.
 *
 * Shares sold or given for a takeover raise shareholders' equity by about what
 * they were worth, and a buyback lowers it. The year's own profit is taken out
 * of that change. Null when the accounts cannot tell the two apart.
 */
export function looksLikeSplit(before: ReportedPeriod, after: ReportedPeriod): boolean | null {
  const [s0, s1] = [before.lines.diluted_shares, after.lines.diluted_shares];
  if (!s0?.greaterThan(0) || !s1?.greaterThan(0)) return null;
  const times: Decimal = s1.dividedBy(s0);
  if (times.lessThan(JUMP_UP) && times.greaterThan(JUMP_DOWN)) return false;
  const [e0, e1, profit] = [before.lines.shareholders_equity, after.lines.shareholders_equity, after.lines.net_income];
  if (!e0?.greaterThan(0) || !e1 || !profit || before.currency !== after.currency) return null;
  const moved = e1.minus(e0).minus(profit).dividedBy(e0);
  const suggested = times.minus(1).times(PAID_FOR);
  return suggested.greaterThan(0) ? moved.lessThan(suggested) : moved.greaterThan(suggested);
}
