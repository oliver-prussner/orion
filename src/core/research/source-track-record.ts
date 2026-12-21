import type { TrackRecordRow } from "@/core/db/repositories/evidence-checks";
import { isForwardLooking } from "@/core/db/repositories/evidence-checks";
import { toDecimal, type Decimal } from "@/core/finance";

/**
 * Source track record (spec §18): which publishers proved right. Pure.
 *
 * - Forecasts: of a publisher's forward-looking claims (guidance, consensus,
 *   opinions, speculation) whose outcome ollie recorded, how many came true.
 *   Hit rate counts "right" as 1 and "partly" as a half.
 * - Reliability: of its claims ollie reviewed against the source, how many
 *   were found current rather than out of date or in conflict.
 * Rates are null below MIN_FOR_RATE, so one claim does not make a reputation.
 */

export const MIN_FOR_RATE = 3;

export interface PublisherRecord {
  readonly publisher: string;
  readonly claims: number;
  readonly forecasts: { readonly open: number; readonly right: number; readonly partly: number; readonly wrong: number; readonly hitRate: Decimal | null };
  readonly reviews: { readonly checked: number; readonly outdated: number; readonly conflicting: number; readonly reliability: Decimal | null };
}

/** Publisher names compared without case or extra spaces, shown as first seen. */
const keyOf = (publisher: string) => publisher.trim().replace(/\s+/g, " ").toLowerCase();

export function sourceTrackRecord(rows: readonly TrackRecordRow[]): PublisherRecord[] {
  type Acc = { publisher: string; claims: number; open: number; right: number; partly: number; wrong: number; checked: number; outdated: number; conflicting: number };
  const by = new Map<string, Acc>();
  for (const r of rows) {
    const k = keyOf(r.publisher);
    if (k === "") continue;
    const a = by.get(k) ?? { publisher: r.publisher.trim().replace(/\s+/g, " "), claims: 0, open: 0, right: 0, partly: 0, wrong: 0, checked: 0, outdated: 0, conflicting: 0 };
    a.claims += 1;
    if (isForwardLooking(r.category)) {
      if (r.outcome === null) a.open += 1;
      else a[r.outcome] += 1;
    }
    if (r.verdict) a[r.verdict] += 1;
    by.set(k, a);
  }
  return [...by.values()]
    .map((a): PublisherRecord => {
      const resolved = a.right + a.partly + a.wrong;
      const reviewed = a.checked + a.outdated + a.conflicting;
      return {
        publisher: a.publisher,
        claims: a.claims,
        forecasts: {
          open: a.open,
          right: a.right,
          partly: a.partly,
          wrong: a.wrong,
          hitRate: resolved >= MIN_FOR_RATE ? toDecimal(a.right).plus(toDecimal(a.partly).div(2)).div(resolved) : null,
        },
        reviews: { checked: a.checked, outdated: a.outdated, conflicting: a.conflicting, reliability: reviewed >= MIN_FOR_RATE ? toDecimal(a.checked).div(reviewed) : null },
      };
    })
    .sort((x, y) => {
      const rx = x.forecasts.right + x.forecasts.partly + x.forecasts.wrong;
      const ry = y.forecasts.right + y.forecasts.partly + y.forecasts.wrong;
      return ry - rx || y.claims - x.claims || x.publisher.localeCompare(y.publisher);
    });
}
