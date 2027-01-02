import type { PGlite } from "@electric-sql/pglite";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { ORION_TOOLS, runTool } from "@/core/ai/tools";
import { universeRepository } from "@/core/db/repositories/universe";
import { plainDate } from "@/core/finance";
import { parseSecInstance } from "@/core/marketdata";
import { averageBasicCount, capitalFigures, coverCount, dealQuotes, isDealNews, reportQuotes, sharesBeyondCover, SPLIT_WORDS, tagWords, trailingYear } from "@/core/research/capital-check";
import { createTestDatabase, createUser } from "./test-database";

// Made-up companies, figures and filings only.
const ALICE = "00000000-0000-4000-8000-0000000f7101";
const NOW = new Date("2027-01-20T01:00:00Z");
const BALANCE = plainDate("2026-09-30");

type Fact = [tag: string, value: string, unit: "shares" | "USD" | "EUR" | "perShare" | "pure", to: string, more?: { from?: string; members?: string[] }];
function instance(facts: readonly Fact[]): string {
  const contexts = facts.map(([, , , to, m], i) => `<context id="c${i}"><entity><identifier scheme="http://www.sec.gov/CIK">1</identifier>${m?.members ? `<segment>${m.members.map((x) => `<xbrldi:explicitMember dimension="us-gaap:SomeAxis">${x}</xbrldi:explicitMember>`).join("")}</segment>` : ""}</entity><period>${m?.from ? `<startDate>${m.from}</startDate><endDate>${to}</endDate>` : `<instant>${to}</instant>`}</period></context>`);
  const units = '<unit id="shares"><measure>shares</measure></unit><unit id="USD"><measure>iso4217:USD</measure></unit><unit id="EUR"><measure>iso4217:EUR</measure></unit><unit id="pure"><measure>pure</measure></unit><unit id="perShare"><divide><unitNumerator><measure>iso4217:USD</measure></unitNumerator><unitDenominator><measure>shares</measure></unitDenominator></divide></unit>';
  return `<?xml version="1.0"?><xbrl xmlns="http://www.xbrl.org/2003/instance">${contexts.join("")}${units}${facts.map(([tag, value, unit], i) => `<${tag} contextRef="c${i}" decimals="0" id="f${i}" unitRef="${unit}">${value}</${tag}>`).join("")}</xbrl>`;
}

const Q3 = { from: "2026-07-01" };
const YTD = { from: "2026-01-01" };
const QUARTER: Fact[] = [
  ["dei:EntityCommonStockSharesOutstanding", "15900000", "shares", "2026-11-02"],
  ["us-gaap:WeightedAverageNumberOfSharesOutstandingBasic", "43700000", "shares", "2026-09-30", Q3],
  ["us-gaap:WeightedAverageNumberOfSharesOutstandingBasic", "40000000", "shares", "2026-09-30", YTD],
  ["us-gaap:ClassOfWarrantOrRightOutstanding", "27800000", "shares", "2026-09-30", { members: ["mkup:PreFundedWarrantsMember"] }],
  ["us-gaap:ClassOfWarrantOrRightExercisePriceOfWarrantsOrRights1", "0.001", "perShare", "2026-09-30", { members: ["mkup:PreFundedWarrantsMember"] }],
  ["us-gaap:ClassOfWarrantOrRightOutstanding", "31000000", "shares", "2025-12-31", { members: ["mkup:PreFundedWarrantsMember"] }],
  ["us-gaap:AntidilutiveSecuritiesExcludedFromComputationOfEarningsPerShareAmount", "2000000", "shares", "2026-09-30", Q3],
  ["us-gaap:AntidilutiveSecuritiesExcludedFromComputationOfEarningsPerShareAmount", "1900000", "shares", "2026-09-30", YTD],
  ["us-gaap:CashAndCashEquivalentsAtCarryingValue", "69179000", "USD", "2026-09-30"],
  ["us-gaap:CashAndCashEquivalentsAtCarryingValue", "69200000", "USD", "2026-09-30"],
  ["us-gaap:CashAndCashEquivalentsAtCarryingValue", "50000000", "USD", "2026-09-30", { members: ["us-gaap:FairValueInputsLevel1Member"] }],
  ["us-gaap:LongTermDebtNoncurrent", "120439000", "USD", "2026-09-30"],
  ["us-gaap:LongTermDebtCurrent", "0", "USD", "2026-09-30"],
  ["mkup:LiabilityRelatedToSaleOfFutureRoyaltiesNoncurrent", "105724000", "USD", "2026-09-30"],
  ["us-gaap:StandardProductWarrantyAccrual", "4000000", "USD", "2026-09-30"],
  ["us-gaap:StockIssuedDuringPeriodSharesNewIssues", "5000000", "shares", "2026-10-15", { from: "2026-10-15", members: ["us-gaap:SubsequentEventMember"] }],
  ["us-gaap:NetCashProvidedByUsedInOperatingActivities", "-60000000", "USD", "2026-09-30", YTD],
  ["us-gaap:NetCashProvidedByUsedInOperatingActivities", "-90000000", "USD", "2025-09-30", { from: "2025-01-01" }],
  ["us-gaap:PaymentsToAcquirePropertyPlantAndEquipment", "3000000", "USD", "2026-09-30", YTD],
  ["us-gaap:PaymentsToAcquirePropertyPlantAndEquipment", "1000000", "USD", "2025-09-30", { from: "2025-01-01" }],
];
const YEAR: Fact[] = [
  ["us-gaap:NetCashProvidedByUsedInOperatingActivities", "-130000000", "USD", "2025-12-31", { from: "2025-01-01" }],
  ["us-gaap:PaymentsToAcquirePropertyPlantAndEquipment", "2000000", "USD", "2025-12-31", { from: "2025-01-01" }],
  ["us-gaap:ShareBasedCompensationArrangementByShareBasedPaymentAwardOptionsOutstandingNumber", "4000000", "shares", "2025-12-31"],
  ["us-gaap:ShareBasedCompensationArrangementByShareBasedPaymentAwardOptionsOutstandingWeightedAverageExercisePrice", "2.06", "perShare", "2025-12-31"],
];
const numbers = (lines: readonly { what: string; value: { toString(): string } }[]) => lines.map((l) => `${l.what}: ${l.value.toString()}`);

describe("capital check figures (D-171)", () => {
  const facts = parseSecInstance(instance(QUARTER));
  const { groups, afterBalanceDay } = capitalFigures(facts, BALANCE);

  it("sees warrants already paid for, by name and by the gap to the cover", () => {
    expect(groups.warrants.map((l) => [l.what, l.of, l.value.toString()])).toEqual([
      ["Warrants outstanding", "Pre funded warrants", "27800000"],
      ["Warrant exercise price", "Pre funded warrants", "0.001"],
    ]);
    const cover = coverCount(facts);
    expect(cover).toMatchObject({ on: "2026-11-02", classes: [] });
    // 43.7m in the average less 15.9m on the cover.
    expect(sharesBeyondCover(cover, averageBasicCount(facts, BALANCE))?.toString()).toBe("27800000");
  });

  it("keeps the exact figure of a rounded pair, the newest quarter of a pair of periods, and no zeros or product warranties", () => {
    expect(numbers(groups.cash)).toEqual(["Cash and cash equivalents: 69179000"]);
    expect(numbers(groups.leftOutOfDilutedCount)).toEqual(["Left out of the diluted count: 2000000"]);
    expect(numbers(groups.loans)).toEqual(["Long term debt noncurrent: 120439000"]);
    expect(numbers(groups.otherClaims)).toEqual(["Liability related to sale of future royalties noncurrent: 105724000"]);
    expect(numbers(afterBalanceDay)).toEqual(["Stock issued during period shares new issues: 5000000"]);
  });

  it("leaves out the terms of a loan with nothing owing, and keeps those of an undrawn bank line", () => {
    const of = (name: string) => ({ members: [`mkup:${name}Member`, "mkup:GuaranteedMember"] });
    const repaid = parseSecInstance(
      instance([
        ["us-gaap:LongTermDebt", "0", "USD", "2026-09-30", of("NotesDue2027")],
        ["us-gaap:DebtInstrumentFaceAmount", "297000000", "USD", "2026-09-30", of("NotesDue2027")],
        ["us-gaap:DebtInstrumentInterestRateStatedPercentage", "0.06694", "pure", "2026-09-30", of("NotesDue2027")],
        ["us-gaap:LongTermDebtCurrent", "0", "USD", "2026-09-30", of("NotesDue2030")],
        ["us-gaap:LongTermDebtNoncurrent", "440000000", "USD", "2026-09-30", of("NotesDue2030")],
        ["us-gaap:DebtInstrumentFaceAmount", "444000000", "USD", "2026-09-30", of("NotesDue2030")],
        ["us-gaap:LineOfCredit", "0", "USD", "2026-09-30", of("Revolver")],
        ["us-gaap:LineOfCreditFacilityMaximumBorrowingCapacity", "750000000", "USD", "2026-09-30", of("Revolver")],
      ]),
    );
    expect(capitalFigures(repaid, BALANCE).groups.loanTerms.map((l) => l.value.toString())).toEqual(["444000000", "750000000"]);
  });

  it("reads loans under a company's own tags, drops a repaid note from an older report too, and doubts an odd conversion price", () => {
    const note = (year: string) => ({ members: [`mkup:ConvertibleNotesDue${year}Member`, "us-gaap:ConvertibleDebtMember"] });
    const now = capitalFigures(
      parseSecInstance(
        instance([
          ["mkup:SecuredDebtNet", "902128000", "USD", "2026-09-30"],
          ["mkup:SeniorNotesNet", "445323000", "USD", "2026-09-30"],
          ["mkup:TermLoansReceivableNet", "77000000", "USD", "2026-09-30"],
          ["mkup:LongTermDebtMaturityAfterYearFour", "325000000", "USD", "2026-09-30"],
          ["mkup:SeniorNotesIssuanceCostsNet", "4000000", "USD", "2026-09-30"],
          ["us-gaap:LossContingencyAccrualAtCarryingValue", "57900000", "USD", "2026-09-30"],
          ["us-gaap:LineOfCreditFacilityInterestRateAtPeriodEnd", "0.0544", "pure", "2026-09-30"],
          ["mkup:LongTermDebtGrossCurrentMaturities", "0", "USD", "2026-09-30", note("2026")],
          ["mkup:LongTermDebtGrossExcludingCurrentMaturities", "450000000", "USD", "2026-09-30", note("2030")],
        ]),
      ),
      BALANCE,
    );
    expect(now.groups.loans.map((l) => l.value.toString())).toEqual(["902128000", "445323000", "450000000"]);
    expect(now.groups.otherClaims.map((l) => l.value.toString())).toEqual(["57900000"]);
    expect(now.groups.loanTerms.map((l) => l.value.toString())).toEqual(["0.0544"]);
    const older = parseSecInstance(
      instance([
        ["us-gaap:DebtInstrumentConvertibleConversionPrice1", "57300", "perShare", "2025-12-31", { members: ["mkup:ConvertibleNotesDue2026Member"] }],
        ["us-gaap:DebtInstrumentConvertibleConversionPrice1", "67740", "perShare", "2025-12-31", { members: ["mkup:ConvertibleNotesDue2030Member"] }],
      ]),
    );
    expect(numbers(capitalFigures(older, plainDate("2025-12-31"), now.repaid).groups.conversionTerms)).toEqual([expect.stringMatching(/^Conversion price .*1,000 times too high.*: 67740$/)]);
  });

  it("sees bills sold to a bank, but not what selling them cost", () => {
    const sold = parseSecInstance(
      instance([
        ["us-gaap:TransferOfFinancialAssetsAccountedForAsSalesAmountDerecognized", "91000000", "USD", "2026-09-30"],
        ["mkup:ReceivablesSoldDuringPeriod", "40000000", "USD", "2026-09-30", Q3],
        ["mkup:ReceivablesSoldDuringPeriod", "120000000", "USD", "2026-09-30", YTD],
        ["mkup:LossOnReceivablesSold", "2000000", "USD", "2026-09-30", Q3],
      ]),
    );
    expect(numbers(capitalFigures(sold, BALANCE).groups.soldReceivables).map((l) => l.split(": ")[1])).toEqual(["91000000", "40000000"]);
  });

  it("reads a foreign company under international rules, in its own currency", () => {
    const day = plainDate("2025-12-31");
    const all = { from: "2025-01-01" };
    const foreign = parseSecInstance(
      instance([
        ["dei:EntityCommonStockSharesOutstanding", "210000000", "shares", "2025-12-31", { members: ["mkup:ClassAMember"] }],
        ["dei:EntityCommonStockSharesOutstanding", "900000000", "shares", "2025-12-31", { members: ["mkup:ClassBMember"] }],
        ["ifrs-full:CashAndCashEquivalents", "350000000", "EUR", "2025-12-31"],
        ["ifrs-full:LeaseLiabilities", "40000000", "EUR", "2025-12-31"],
        ["ifrs-full:NoncontrollingInterests", "7000000", "EUR", "2025-12-31"],
        ["ifrs-full:CashFlowsFromUsedInOperatingActivities", "300000000", "EUR", "2025-12-31", all],
        ["ifrs-full:CashFlowsFromUsedInOperatingActivities", "250000000", "EUR", "2024-12-31", { from: "2024-01-01" }],
        // Also shown in dollars for readers' convenience.
        ["ifrs-full:CashFlowsFromUsedInOperatingActivities", "330000000", "USD", "2025-12-31", all],
        ["ifrs-full:PurchaseOfIntangibleAssetsClassifiedAsInvestingActivities", "180000000", "EUR", "2025-12-31", all],
        ["ifrs-full:DividendsPaidToNoncontrollingInterestsClassifiedAsFinancingActivities", "3000000", "EUR", "2025-12-31", all],
      ]),
    );
    expect(coverCount(foreign)!.classes.map((c) => c.shares.toString())).toEqual(["210000000", "900000000"]);
    const { groups: g } = capitalFigures(foreign, day);
    expect([g.cash, g.leases, g.otherClaims].map((l) => `${l[0]!.value.toString()} ${l[0]!.unit}`)).toEqual(["350000000 EUR", "40000000 EUR", "7000000 EUR"]);
    const year = trailingYear(foreign, foreign, day)!;
    // 300m in, less 180m spent on software and licences.
    expect([year.unit, year.freeCashFlow!.toString(), year.items.paidToOutsideOwners!.toString()]).toEqual(["EUR", "120000000", "3000000"]);
  });

  it("finds redeemable preferred shares under a tag of the company's own from the balance sheet's sum (D-198)", () => {
    const sheet = (...more: Fact[]) =>
      numbers(capitalFigures(parseSecInstance(instance([["us-gaap:Assets", "1086000000", "USD", BALANCE], ["us-gaap:Liabilities", "863000000", "USD", BALANCE], ["us-gaap:StockholdersEquity", "201000000", "USD", BALANCE], ...more])), BALANCE).groups.otherClaims);
    expect(sheet()).toEqual([expect.stringMatching(/^Everything between liabilities and shareholders' equity.*: 22000000$/)]);
    expect(sheet(["us-gaap:TemporaryEquityCarryingAmountAttributableToParent", "22000000", "USD", BALANCE])).toEqual(["Temporary equity carrying amount attributable to parent: 22000000"]);
  });

  it("counts shares held as American depositary shares once", () => {
    const cover = coverCount(
      parseSecInstance(
        instance([
          ["dei:EntityCommonStockSharesOutstanding", "1000", "shares", "2026-10-26", { members: ["mkup:OrdinarySharesMember"] }],
          ["dei:EntityCommonStockSharesOutstanding", "300", "shares", "2026-10-26", { members: ["mkup:AmericanDepositarySharesMember"] }],
        ]),
      ),
    )!;
    expect([cover.total.toString(), cover.classes.length]).toEqual(["1000", 0]);
  });

  it("adds up share classes on the cover and draws no conclusion from their average", () => {
    const cover = coverCount(
      parseSecInstance(
        instance([
          ["dei:EntityCommonStockSharesOutstanding", "700", "shares", "2026-10-26", { members: ["us-gaap:CommonClassAMember"] }],
          ["dei:EntityCommonStockSharesOutstanding", "300", "shares", "2026-10-26", { members: ["us-gaap:CommonClassBMember"] }],
        ]),
      ),
    )!;
    expect(cover.total.toString()).toBe("1000");
    expect(cover.classes.map((c) => c.name)).toEqual(["Common class A", "Common class B"]);
    expect(sharesBeyondCover(cover, cover.total.times(2))).toBeNull();
  });

  it("works out the last twelve months, and gives none when a piece is missing", () => {
    const annual = parseSecInstance(instance(YEAR));
    // -130 + -60 - -90 = -100; equipment 2 + 3 - 1 = 4.
    const year = trailingYear(facts, annual, BALANCE)!;
    expect(year).toMatchObject({ from: "2025-10-01", to: "2026-09-30" });
    expect([year.items.operatingCashFlow, year.items.equipment, year.freeCashFlow].map(String)).toEqual(["-100000000", "4000000", "-104000000"]);
    expect(trailingYear(annual, annual, plainDate("2025-12-31"))!.freeCashFlow!.toString()).toBe("-132000000");
    expect(trailingYear(facts, [], BALANCE)).toBeNull();
  });
});

describe("capital check quotes", () => {
  it("quotes what happened and not what could", () => {
    const quotes = reportQuotes([
      "Our failure to comply with these covenants could result in an event of default which, if not cured or waived, could result in the acceleration of our debt.",
      "As of June 30, 2026 we were not in compliance with the liquidity covenant of our credit agreement. We are in talks with the lender.",
      "Securities class action litigation has often been filed against companies whose shares fall, and we may be named.",
      "On May 29, 2026, a holder filed a putative class action against Made Up Inc. in Delaware.",
      "The shares are subject to the Investor Rights Agreement, which governs the registration of the shares for resale.",
      "Exercise of pre-funded warrants | 30,370 | 31",
      "Pre-funded warrants to buy 27,800,000 shares at $0.001 were outstanding on September 30, 2026.",
    ]);
    expect(quotes.map((q) => [q.about, q.quote.slice(0, 24)])).toEqual([
      ["warrants already paid for", "Pre-funded warrants to b"],
      ["warrants already paid for", "Exercise of pre-funded w"],
      ["loan terms broken or waived", "As of June 30, 2026 we w"],
      ["class action", "On May 29, 2026, a holde"],
    ]);
  });

  it("quotes what is still owed for a business bought, not money due to the company", () => {
    const owed = "We will also pay the sellers $75 million in installments (the “Deferred Consideration”), of which $37.5 million remains payable.";
    const more = "The sellers can also earn up to $60 million in earnout payments if the business meets its targets.";
    const quotes = reportQuotes([`${owed} ${more}`, "We may receive contingent consideration of up to $20 million from the buyer of our old rail unit.", "The earnout shares vest when the price is above $12.50, up to 3 million shares in all.", "The remeasurement brought the contingent consideration liability to $6,173 million, which was paid in March 2025.", "At September 30, 2026 we had $52.2 million in deferred revenue payable over time."]);
    expect(quotes).toEqual([{ about: "purchase price still to pay", quote: owed }, { about: "more to pay if a bought business does well", quote: more }]);
  });

  it("takes an 8-K's opening and its amounts, not the form around them", () => {
    const quotes = dealQuotes("8-K", [
      "Class A Common Stock, $0.0001 par value per share | MKUP | The Nasdaq Stock Market LLC",
      "Item 2.03 Creation of a Direct Financial Obligation.",
      "The information set forth in Item 1.01 of this report under the heading of the new loan is incorporated herein by reference.",
      "On December 4, 2026, Made Up Inc. drew on its existing loan agreement with the lender named in the last quarterly report of the company.",
      "Following this draw of $750 million, the amount owed is approximately $2.88 billion. A summary is incorporated by reference.",
      "Item 9.01 Financial Statements and Exhibits.",
      "The company sold 5,000,000 shares according to a line that stands among the exhibits.",
    ]);
    expect(quotes).toEqual([
      "On December 4, 2026, Made Up Inc. drew on its existing loan agreement with the lender named in the last quarterly report of the company.",
      "Following this draw of $750 million, the amount owed is approximately $2.88 billion.",
    ]);
  });

  it("gives what is paid when a deal's opening does not", () => {
    const item = "Item 3.02. Unregistered Sales of Equity Securities.";
    const opening = "On November 13, 2026, Made Up Inc. (the “Company”) entered into a definitive securities purchase agreement with Seller Midco, LLC, pursuant to which it will acquire all of the interests of Peak Example, LLC (the “Pending Acquisition”).";
    const paid = "Consideration for the Pending Acquisition consists of approximately $2.15 billion in cash and approximately 15.56 million shares of the Company’s common stock, par value $0.01 per share, subject to customary adjustments.";
    expect(dealQuotes("8-K", [item, `${opening} ${paid}`, "Item 9.01"]).some((q) => q.includes("$2.15 billion in cash and approximately 15.56 million shares"))).toBe(true);
    const sale = "The Purchase Agreement provides for a purchase price of $74 million, subject to customary adjustments.";
    expect(dealQuotes("8-K", ["Item 1.01 Entry into a Material Definitive Agreement.", opening, sale, "Item 9.01"])).toContain(sale);
  });

  it("tells a deal's headline from other news to investors", () => {
    for (const deal of ["Made Up Inc. Announces Agreement to Sell Unit for $74 Million", "Made Up Inc. Announces Core Basin Acquisition", "Made Up Inc. Prices $300 Million Senior Notes Offering", "Made Up Inc. Completes Sale of Its Rail Business", "Made Up Inc. to Buy Example Corp for Cash"]) expect(isDealNews(deal), deal).toBe(true);
    for (const talk of ["Made Up Inc. to Present at a Healthcare Conference", "Made Up Inc. Names New Finance Chief", "Made Up Inc. Reports Third Quarter Results", "Made Up Inc. Receives Approval for Its Drug"]) expect(isDealNews(talk), talk).toBe(false);
  });

  it("knows a consolidation in its usual wordings", () => {
    for (const words of ["a 1-for-30 reverse stock split", "a one-for-ten (1:10) reverse stock split", "effected a share consolidation"]) expect(SPLIT_WORDS.test(words)).toBe(true);
    expect(SPLIT_WORDS.test("we split the costs one for one")).toBe(false);
    expect(tagWords("ClassOfWarrantOrRightOutstanding")).toBe("Class of warrant or right outstanding");
  });
});

describe("check_share_count_and_debt", () => {
  let client: PGlite;
  let db: Awaited<ReturnType<typeof createTestDatabase>>["db"];
  const call = (input: unknown) => runTool(ORION_TOOLS.find((t) => t.name === "check_share_count_and_debt")!, { db, userId: ALICE, origin: "https://orion.example", now: NOW }, input);
  const filings: [form: string, filed: string, period: string, document: string, items: string][] = [
    ["8-K", "2026-12-21", "2026-12-21", "split.htm", "5.03,9.01"],
    ["8-K", "2026-12-01", "2026-12-01", "gone.htm", "2.03"],
    ["8-K", "2026-11-05", "2026-11-05", "results.htm", "2.02,9.01"],
    ["10-Q", "2026-11-04", "2026-09-30", "q3.htm", ""],
    ["10-K", "2026-03-01", "2025-12-31", "year.htm", ""],
    ["8-K", "2026-12-15", "2026-12-15", "deal.htm", "7.01,9.01"],
    ["8-K", "2026-12-08", "2026-12-08", "talk.htm", "7.01,9.01"],
    ["8-K", "2026-11-20", "2026-11-20", "loan.htm", "1.01,9.01"],
  ];
  const list = { cik: "11", filings: { recent: { accessionNumber: filings.map((_, i) => `0000000011-26-00000${i}`), form: filings.map((f) => f[0]), filingDate: filings.map((f) => f[1]), reportDate: filings.map((f) => f[2]), primaryDocument: filings.map((f) => f[3]), items: filings.map((f) => f[4]), primaryDocDescription: filings.map(() => "") } } };
  const attached = (name: string) => `<html><body><table><tr><td>2</td><td>Release</td><td><a href="/Archives/edgar/data/11/x/${name}">${name}</a></td><td>EX-99.1</td><td>1000</td></tr></table></body></html>`;
  const release = (...lines: string[]) => `<html><body>${lines.map((l) => `<p>${l}</p>`).join("")}</body></html>`;
  const pages: Record<string, string> = {
    "0000000011-26-000005-index.htm": attached("deal-release.htm"),
    "deal-release.htm": release("Made Up Inc. Announces Agreement to Sell Its Rail Unit", "The buyer will pay $74 million in cash for the unit at closing, which is expected in January."),
    "0000000011-26-000006-index.htm": attached("talk-release.htm"),
    "talk-release.htm": release("Made Up Inc. to Present at a Conference", "The talk starts at noon and seats cost $20 to those who buy them."),
    "0000000011-26-000007-index.htm": attached("loan-release.htm"),
    "loan-release.htm": release("Made Up Inc. Closes New Credit Facility", "The company may borrow up to $90 million under the loan until 2030."),
    "loan.htm": release("Item 1.01 Entry into a Material Definitive Agreement.", "On November 20, 2026, Made Up Inc. issued the press release attached to this report about its agreement with a bank.", "SIGNATURE"),
    "q3_htm.xml": instance(QUARTER),
    "year_htm.xml": instance(YEAR),
    "q3.htm": "<html><body><p>There is substantial doubt about our ability to continue as a going concern.</p></body></html>",
    "split.htm": "<html><body><p>Item 5.03 Amendments to Articles.</p><p>On December 21, 2026, Made Up Inc. filed an amendment to effect a 1-for-30 reverse stock split of its common stock.</p><p>SIGNATURE</p></body></html>",
  };
  let refuse: boolean;

  beforeAll(async () => {
    ({ client, db } = await createTestDatabase());
    await createUser(client, ALICE, "alice-capital-check@example.com");
    await universeRepository(db).saveCompanies([{ cik: "11", name: "Made Up Inc", ticker: "MKUP", exchange: "Nasdaq" }], new Date("2026-12-01T00:00:00Z"));
  }, 60_000);
  beforeEach(() => {
    refuse = false;
    vi.stubEnv("SEC_USER_AGENT", "Test test@example.com");
    vi.stubGlobal("fetch", async (url: string) => {
      if (refuse) return new Response("", { status: 429 });
      if (url.includes("/submissions/")) return new Response(JSON.stringify(list));
      const page = pages[url.slice(url.lastIndexOf("/") + 1)];
      return page ? new Response(page) : new Response("", { status: 404 });
    });
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
  });

  it("gives the sheet with what was filed since, and says what it could not find", async () => {
    const r = (await call({ securities: ["NASDAQ:MKUP", "ASX:ZZQ"] })) as { ok: boolean; result: { companies: Record<string, unknown>[] } };
    expect(r.ok).toBe(true);
    const [sheet, abroad] = r.result.companies;
    expect(sheet).toMatchObject({
      security: "NASDAQ:MKUP",
      report: { form: "10-Q", balanceDay: "2026-09-30", old: false },
      shares: { onCover: "15900000", averageAboveCover: "27800000" },
      atBalanceDay: { options: [{ what: "Options outstanding", value: "4000000", unit: "shares" }, { what: "Options outstanding: average exercise price", value: "2.06" }] },
      fromTheLastAnnualReport: { balanceDay: "2025-12-31", groups: ["options"] },
      lastTwelveMonths: { freeCashFlow: "-104000000" },
      quotesFromTheReport: [{ about: "may not last a year" }],
      splitWarning: expect.stringContaining("same side"),
      filedSince: [{ form: "8-K", filedOn: "2026-12-21", quotes: [expect.stringContaining("1-for-30")] }, { filedOn: "2026-12-15", about: ["told investors"], url: expect.stringContaining("deal-release.htm"), quotes: [expect.stringMatching(/Sell Its Rail Unit.*\$74 million/)] },
        { filedOn: "2026-12-01", about: ["took on debt"], notRead: true },
        { filedOn: "2026-11-20", about: ["signed a material agreement"], quotes: [expect.stringContaining("agreement with a bank"), expect.stringMatching(/New Credit Facility.*\$90 million/)] },
      ],
      notFound: expect.arrayContaining(["leases", "preferred shares"]),
    });
    expect((sheet as { notFound: string[] }).notFound).not.toContain("staff options");
    expect(abroad).toMatchObject({ security: "ASX:ZZQ", problem: expect.stringContaining("Only US filers") });
  });

  it("gives many companies in brief, opening only a filing that may hold a split", async () => {
    const r = (await call({ securities: ["NASDAQ:MKUP"], brief: true })) as { result: { companies: Record<string, unknown>[] } };
    expect(r).toMatchObject({
      ok: true,
      result: {
        companies: [
          {
            shares: { onCover: "15900000", averageAboveCover: "27800000" },
            warrants: ["Warrants outstanding (Pre funded warrants): 27800000", "Warrant exercise price (Pre funded warrants): 0.001"],
            cash: ["Cash and cash equivalents: 69179000"],
            freeCashFlowLastTwelveMonths: "-104000000",
            splitWarning: expect.any(String),
            filedSince: ["2026-12-21 8-K: changed its charter or bylaws, as for a share split", "2026-12-01 8-K: took on debt", "2026-11-20 8-K: signed a material agreement"],
          },
        ],
      },
    });
    expect(JSON.stringify(r)).not.toContain("quote");
    expect(await call({ securities: ["A", "B", "C", "D", "E", "F"].map((t) => `NASDAQ:${t}`) })).toMatchObject({ ok: false, message: expect.stringContaining("with brief") });
  });

  it("counts a foreign company's repeated and empty notices instead of listing them", async () => {
    const own = list.filings;
    const rows: [string, string, string, string][] = [["6-K", "2026-12-20", "2026-12-20", "buy2.htm"], ["6-K", "2026-12-13", "2026-12-13", "buy1.htm"], ["6-K", "2026-12-10", "2026-12-10", "fine.htm"], ["20-F", "2026-11-04", "2026-09-30", "q3.htm"]];
    list.filings = { recent: { accessionNumber: rows.map((_, i) => `0000000011-26-00001${i}`), form: rows.map((r) => r[0]), filingDate: rows.map((r) => r[1]), reportDate: rows.map((r) => r[2]), primaryDocument: rows.map((r) => r[3]), items: rows.map(() => ""), primaryDocDescription: rows.map(() => "") } };
    const weekly = "<html><body><p>Made Up N.V. expects to repurchase shares for up to $15 million by February.</p></body></html>";
    Object.assign(pages, { "buy2.htm": weekly, "buy1.htm": weekly, "fine.htm": "<html><body><p>Made Up N.V. has moved its office to a new street.</p></body></html>" });
    try {
      expect(await call({ securities: ["NASDAQ:MKUP"] })).toMatchObject({ result: { companies: [{ foreignNoticesNotShown: 2, filedSince: [{ filedOn: "2026-12-20", quotes: [expect.stringContaining("$15 million")] }] }] } });
    } finally {
      list.filings = own;
    }
  });

  it("says so when SEC refuses or its contact setting is missing", async () => {
    refuse = true;
    expect(await call({ securities: ["NASDAQ:MKUP"] })).toMatchObject({ ok: true, result: { companies: [{ problem: expect.stringContaining("could not be read") }] } });
    vi.stubEnv("SEC_USER_AGENT", "");
    expect(await call({ securities: ["NASDAQ:MKUP"] })).toMatchObject({ ok: true, result: { companies: [{ problem: expect.stringContaining("contact setting") }] } });
  });
});
