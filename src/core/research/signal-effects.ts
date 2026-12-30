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
  short_interest_falling: {
    excess: null,
    finding: "On the ASX, the least shorted shares went on to do best, but a change in short positions did not by itself predict later returns.",
    caution: "Short sellers may be closing for reasons of their own, such as cost, and not because the company improved.",
    source: { label: "Comerton-Forde, Do, Gray and Manton, ASX 200 shares, 2012 to 2014", url: "https://minerva-access.unimelb.edu.au/server/api/core/bitstreams/2acb73ae-2c88-5de3-83c2-a7a9c8cc2fed/content" },
  },
  short_interest_rising: {
    excess: null,
    finding: "On the ASX, how heavily a share was shorted mattered, not how fast that rose: the most shorted fifth (6.6% of shares on average) roughly matched the market, while the least shorted fifth beat it.",
    caution: "Short positions are often hedges against another holding, and a crowded short can push the price up sharply.",
    source: { label: "Comerton-Forde, Do, Gray and Manton, ASX 200 shares, 2012 to 2014", url: "https://minerva-access.unimelb.edu.au/server/api/core/bitstreams/2acb73ae-2c88-5de3-83c2-a7a9c8cc2fed/content" },
  },
  price_below_bear_case: none("The market may know something the valuation does not; check the value if it goes badly before treating the gap as a bargain."),
  discovery_prescreen: none("The screen reads past figures only and knows nothing about price, so a good company may already be fully priced."),
  discovery_inflection: none("One year of improvement often reverses, and the figures are months old when filed."),
  trial_stopped: none(
    "A study can stop for business reasons, slow enrolment or because it already met its goal, and a large drug maker has many studies, so one stop may not matter. The registry update can lag the company's own announcement.",
  ),
  mining_lease_granted: none(
    "A grant is often expected for months and the company may have announced the application; a lease is a permit to mine, not proof the mine will pay. The register can name a subsidiary Orion does not match.",
  ),
  mining_lease_ended: none("Companies drop titles they no longer need all the time; one title may be a small part of the ground they hold."),
  serious_recall: none("Most recalls cover a few lots and cost little; the record often names a subsidiary, and the company may have disclosed it first."),
  insider_buying: {
    // 0.41% a month, the middle of the study's 0.37% to 0.47%, times the months.
    excess: { 1: "0.0041", 3: "0.0123", 6: "0.0246", 12: "0.0492" },
    finding: "US company insiders' own purchases beat the market by about 0.4% a month over the following year (1975 to 1996). A later study found more than 2% in the next month when several insiders bought together.",
    caution: "The study is old, US filings now reach everyone within two days, and insiders of falling companies also buy too early or to show confidence.",
    source: { label: "Jeng, Metrick and Zeckhauser", url: "https://www.nber.org/papers/w6913" },
  },
  late_report: {
    // The mildest group in the study (accounting reasons): -1.11% by trading day 62 and -4.47% by day 182. 1 and 6 months are on a straight line between; 12 months keeps the day 182 figure.
    excess: { 1: "-0.0037", 3: "-0.0111", 6: "-0.0290", 12: "-0.0447" },
    finding: "US companies that said a report would be late fell short of the market for months afterwards: about 1% over three months at the mildest, and far more when the reason was not about accounting.",
    caution: "Many late reports are filed within the extra days allowed and nothing follows. Orion does not read the reason given, so read the notice itself.",
    source: { label: "Bartov and Konchitchki", url: "https://escholarship.org/uc/item/1sp8v8v3" },
  },
  auditor_change: {
    excess: null,
    finding: "Shares fell on the day when the change was reported in some ways (about 1% to 3%), and studies found no lasting move after that.",
    caution: "Most auditor changes are routine, such as saving fees or regular rotation. A resignation, or a disagreement named in the notice, matters more.",
    source: { label: "Lynch, 2008", url: "https://core.ac.uk/download/211326746.pdf" },
  },
  figures_unreliable: none("The price usually falls the same day, so most of the damage may already be done; some corrections are small and technical."),
  cautious_tone: none(
    "Orion has not read a study of its own word list. A recession, a lawsuit already in the news or new risk-factor wording that every company adds also raise the count; a newly present \"going concern\" or \"material weakness\" matters more than the rate.",
  ),
  wording_changed: {
    // Changers lagged non-changers by 0.31% to 0.56% a month. Half the low end is taken as the changers' own share of that gap (Orion's choice), for the study's three month holding period, then held.
    excess: { 1: "-0.0016", 3: "-0.0047", 6: "-0.0047", 12: "-0.0047" },
    finding: "US companies whose reports changed most from a year earlier did 0.3% to 0.6% a month worse than those whose reports hardly changed (1995 to 2014), with no reaction on the day. Most changes were bad news.",
    caution: "Orion only counts words. A merger, a new accounting rule or a rewrite by new lawyers also changes the text, and the gap in the study was against unchanged companies, not the market.",
    source: { label: "Cohen, Malloy and Nguyen, Lazy Prices", url: "https://www.nber.org/papers/w25084" },
  },
  class_action: {
    // US securities suits averaged -0.6% a month over the first year (the milder of the study's figures; the first six months averaged -1.7%).
    // The first month is left at zero because a second study of 845 suits found no significant move in the 30 trading days after filing.
    excess: { 1: "0", 3: "-0.0180", 6: "-0.0360", 12: "-0.0720" },
    finding: "US companies sued by shareholders fell about 4% around the filing, then lagged by about 0.6% a month over the next year (650 companies, 1996 to 2007). By two years there was no gap.",
    caution: "The study covers US suits by shareholders. Orion reads only the title of the ASX announcement, so this may be a claim by customers or staff, which can be small, insured or fail.",
    source: { label: "Bauer and Braun, 2010", url: "https://core.ac.uk/download/357562143.pdf" },
  },
  director_selling: {
    // Large companies: -1.84% over 20 trading days for someone following the published notice (Table 6); -5.00%, -6.80% and -11.44% by days 60, 120 and 250 after the sale (Table 2).
    excess: { 1: "-0.0184", 3: "-0.0500", 6: "-0.0680", 12: "-0.1144" },
    finding: "After directors of large Australian companies sold, the shares fell about 5% short of similar-sized companies over three months and 11% over a year (2005 to 2015).",
    caution: "Directors also sell to pay tax, buy a house or spread their money, and may keep most of their shares; the notice says how many are left. The longer figures count from the sale, a few days before the notice. For small and medium companies the one-year result could be chance.",
    source: { label: "Study of Australian directors' trades, 2005 to 2015", url: "https://core.ac.uk/download/212722098.pdf" },
  },
  results_reaction: {
    // The published gain (7.55% a year between the strongest and weakest reactions) is not used: a later study found it gone outside the smallest companies.
    excess: null,
    finding: "US shares that jumped at results used to keep beating those that fell for months afterwards. Later work found that gone by 2006, except among the smallest companies.",
    caution: "Most of the move is over by the time anyone reads about it, and a jump can come from a one-off item or other news the same day. Treat it as a reason to read the results, not to act.",
    source: { label: "Subrahmanyam's review of both kinds of study, UCLA Anderson", url: "https://anderson-review.ucla.edu/is-post-earnings-announcement-drift-a-thing-again" },
  },
  quarter_turned_up: none("The results came out weeks before the figures reached Orion, so the price has usually moved. One large order or a cheap comparison can make one quarter look strong."),
  quarter_turned_down: none("The results came out weeks before the figures reached Orion, so the price has usually moved. A write-down, a legal bill or one late order can make one quarter look weak."),
};
