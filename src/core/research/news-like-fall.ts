import { daysBetween, toDecimal, type PlainDate } from "@/core/finance";
import { tradedLikeNews, type DayTraded } from "@/core/marketdata";

/**
 * A fall the market took as news (D-116): one day's close at least this much
 * below the last, on several times the usual trading. It stands in for news
 * Orion cannot read, such as the announcements of ASX companies ollie does not
 * follow. Heavy trading in money as well as shares rules out splits and
 * mistyped prices.
 */
export const NEWS_LIKE_FALL = toDecimal("0.10");
/** Closes further apart than this are a halt or a hole in the prices, not one day's move. */
const ONE_SESSION_DAYS = 7;

export interface NewsLikeFall {
  readonly on: PlainDate;
  readonly text: string;
}

/** The newest such fall after `after`, or null. `days` is oldest first, one per day, with some from before `after` to know the usual trading. */
export function newsLikeFall(days: readonly DayTraded[], after: PlainDate): NewsLikeFall | null {
  for (let i = days.length - 1; i > 0 && days[i]!.date > after; i -= 1) {
    const day = days[i]!;
    const before = days[i - 1]!;
    if (!before.close.gt(0) || daysBetween(before.date, day.date) > ONE_SESSION_DAYS) continue;
    const fall = day.close.div(before.close).minus(1).neg();
    if (fall.gte(NEWS_LIKE_FALL) && tradedLikeNews(days, i)) return { on: day.date, text: `the share fell ${fall.times(100).toFixed(0)}% in a day on heavy trading, for a reason Orion has not seen` };
  }
  return null;
}
