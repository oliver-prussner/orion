import { daysBetween, type Decimal, type PlainDate } from "@/core/finance";
import type { IdeaStage } from "./ideas";
import type { NextStep } from "./new-companies";

/**
 * First looks (D-155): a company Claude valued roughly, at what price, and
 * whether it deserved a full case. Rough values are Claude's own estimates.
 */

export const FIRST_LOOK_VERDICTS = ["full_case", "on_hold", "set_aside"] as const;
export type FirstLookVerdict = (typeof FIRST_LOOK_VERDICTS)[number];

export interface FirstLook {
  readonly exchangeCode: string;
  readonly ticker: string;
  readonly companyName: string;
  readonly lookedOn: PlainDate;
  readonly currency: string;
  readonly price: Decimal;
  readonly priceDate: PlainDate;
  /** Null when the look stopped before a value. */
  readonly values: { readonly bear: Decimal; readonly base: Decimal; readonly bull: Decimal } | null;
  readonly verdict: FirstLookVerdict;
  readonly reason: string;
  readonly lookAgainBelow: Decimal | null;
  readonly lookAgainWhen: string | null;
}

/** After this long, results and prices have moved on enough to look again. */
export const LOOK_LASTS_DAYS = 180;

export const listingKey = (l: { readonly exchangeCode: string; readonly ticker: string }) => `${l.exchangeCode}:${l.ticker}`;

/** A close Orion read after a look. */
export interface LaterClose {
  readonly close: Decimal;
  readonly on: PlainDate;
}

/** Closes are as traded, so a share split looks like a fall. Below this part of the price then, it is taken for one. */
const SPLIT_LIKE = 0.4;

/** Whether the price has come down to the one named as worth another look, since the look (D-156). */
export const cameDown = (look: FirstLook, later: LaterClose | undefined): boolean =>
  look.verdict !== "full_case" &&
  look.lookAgainBelow !== null &&
  later !== undefined &&
  later.on > look.priceDate &&
  look.price.greaterThan(look.lookAgainBelow) &&
  later.close.lessThanOrEqualTo(look.lookAgainBelow) &&
  later.close.greaterThanOrEqualTo(look.price.times(SPLIT_LIKE));

/** Whether a recent look decided against a full case, and its price has not since come down to the one named. */
export const isPassedOver = (look: FirstLook, today: PlainDate, later?: LaterClose): boolean => look.verdict !== "full_case" && daysBetween(look.lookedOn, today) <= LOOK_LASTS_DAYS && !cameDown(look, later);

/** The rough middle value against the price then: 0.2 is a fifth above it. Null without a value. */
export const gapToPrice = (look: FirstLook): Decimal | null => look.values?.base.dividedBy(look.price).minus(1) ?? null;

/**
 * A company nobody has researched, but that Claude looked at lately and passed
 * over, needs nothing for now. ollie asking for it (triaged) goes first.
 */
export function afterFirstLook(next: NextStep, look: FirstLook | undefined, stage: IdeaStage | null, today: PlainDate, later?: LaterClose): NextStep {
  if (next.step !== "research" || !look || stage === "triaged" || !isPassedOver(look, today, later)) return next;
  return { step: "looked_at", who: "orion", what: "Claude took a first look and passed over it for now, so it needs no research. Press Research next to ask for a full case anyway." };
}

/** One look a company, the newest; of two on one day, the one saved last. Expects newest first. */
export function newestLooks(looks: readonly FirstLook[]): Map<string, FirstLook> {
  const out = new Map<string, FirstLook>();
  for (const l of looks) if (!out.has(listingKey(l))) out.set(listingKey(l), l);
  return out;
}
