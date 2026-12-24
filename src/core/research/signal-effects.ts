import type { OutlookHorizon } from "@/core/finance";
import type { SignalKind } from "./signals";

/**
 * What published studies measured after each kind of signal (D-054). Only
 * figures read in the source itself, on the date given in
 * docs/early-signals.md. A kind with no usable study has no effect: Orion then
 * says it knows no edge and lets its own record decide.
 */
export interface SignalEffect {
  /** Average return over or under the market after the news was public, by horizon, before Orion's cut. Null when none was found or the studies disagree. */
  readonly excess: Readonly<Record<OutlookHorizon, string>> | null;
  /** What the study found, in one or two sentences. */
  readonly finding: string;
  /** Why it may not hold here: always the other side of the case. */
  readonly caution: string;
  readonly source: { readonly label: string; readonly url: string } | null;
}

const none = (caution: string): SignalEffect => ({
  excess: null,
  finding: "Orion has no study it can rely on for what follows this signal, so the estimate is centred on matching the market.",
  caution,
  source: null,
});

export const SIGNAL_EFFECTS: Record<SignalKind, SignalEffect> = {
  director_buying: {
    excess: null,
    finding:
      "In 21,387 trades by Australian directors (2005 to 2015), shares of large companies rose about 2.3% more than expected in the six months after directors bought, but shares of small companies fell about 17% short over a year.",
    caution: "Directors of small companies often buy while the price is falling, or buy a token amount to show support. On the ASX, director selling told investors more than buying.",
    source: { label: "Study of Australian directors' trades, 2005 to 2015", url: "https://core.ac.uk/download/212722098.pdf" },
  },
  large_contract: {
    excess: null,
    finding: "US federal contracts worth at least 10% of a company's yearly sales came with a gain of about 1.8% over the 15 days around the award; smaller ones showed none.",
    caution: "Most of that gain comes before or as the news is read. A contract can also be low margin, be cancelled, or replace one that ended.",
    source: {
      label: "Ferris and others, 2024",
      url: "https://hardcore-davinci-92e74b.netlify.app/publication/government_contracts/J_Corp_Accounting%20Finance%20-%202024%20-%20Ferris%20-%20Corporate%20Value%20Creation%20and%20the%20Award%20of%20Procurement_Contracts.pdf",
    },
  },
  receipts_accelerating: none("Quarterly receipts swing with the timing of a few customer payments, and growth can be bought with spending."),
  guidance_raised: none("The price usually moves the same day, so most of the gain may be gone, and raised guidance raises the bar for the next result."),
  guidance_beaten: none("The price usually moves the same day, and one good period may include one-off items."),
  substantial_holder: none("Many 5% holders are index funds or lenders of shares with no view on the company."),
  short_interest_falling: none("Short sellers may be closing for reasons of their own, such as cost, and not because the company improved."),
  short_interest_rising: none("Short positions are often hedges against another holding, and a crowded short can push the price up sharply."),
  price_below_bear_case: none("The market may know something the valuation does not; check the bear case before treating the gap as a bargain."),
  discovery_prescreen: none("The screen reads past figures only and knows nothing about price, so a good company may already be fully priced."),
  discovery_inflection: none("One year of improvement often reverses, and the figures are months old when filed."),
  trial_stopped: none(
    "A study can stop for business reasons, slow enrolment or because it already met its goal, and a large drug maker has many studies, so one stop may not matter. The registry update can lag the company's own announcement.",
  ),
  serious_recall: none("Most recalls cover a few lots and cost little; the record often names a subsidiary, and the company may have disclosed it first."),
};
