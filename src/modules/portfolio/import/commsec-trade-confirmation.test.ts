import { describe, expect, it } from "vitest";
import { groupIntoLines, type PdfTextCell } from "@/core/sources/pdf-text";
import {
  parseCommsecTradeConfirmation,
  parseCommsecTradeConfirmationPdf,
  toTradeTransactionDraft,
  TradeConfirmationError,
} from "./commsec-trade-confirmation";
import { buildPdf, syntheticNote, type SyntheticNoteOptions } from "./fixtures/synthetic-trade-confirmation";

const parse = (options?: SyntheticNoteOptions) =>
  parseCommsecTradeConfirmation(groupIntoLines(syntheticNote(options).map((t): PdfTextCell => ({ ...t, page: 1 }))));

describe("parseCommsecTradeConfirmation", () => {
  it("reads a single-fill buy", () => {
    const note = parse();
    expect(note.side).toBe("buy");
    expect(note.code).toBe("XYZ");
    expect(note.companyName).toBe("EXAMPLE MINERALS LTD");
    expect(note.tradeDate).toBe("2025-05-02");
    expect(note.settlementDate).toBe("2025-05-06");
    expect(note.currency).toBe("AUD");
    expect(note.totalUnits.toString()).toBe("120");
    expect(note.averagePrice.toString()).toBe("8.25");
    expect(note.consideration.toFixed(2)).toBe("990.00");
    expect(note.brokerage.toFixed(2)).toBe("10.00");
    expect(note.gst.toFixed(2)).toBe("0.91");
    expect(note.total.toFixed(2)).toBe("1000.00");
    expect(toTradeTransactionDraft(note)).toEqual({
      type: "buy",
      code: "XYZ",
      tradeDate: "2025-05-02",
      settlementDate: "2025-05-06",
      quantity: "120",
      price: "8.25",
      amount: "990.00",
      fees: "10.00",
      currency: "AUD",
      externalReference: "commsec:100000001",
    });
  });

  it("reads several fills, including ones that share a line with the left column", () => {
    // 1,000 x 2.10 + 500 x 2.11 + 250 x 2.12 = 2100 + 1055 + 530 = 3685.00
    const note = parse({
      fills: [["1,000", "2.100000"], ["500", "2.110000"], ["250", "2.120000"]],
      averagePrice: "2.105714",
      totalUnits: "1,750",
      consideration: "$3,685.00",
      brokerage: "$19.95",
      gst: "$1.81",
      total: "$3,704.95",
    });
    expect(note.fills.map((f) => [f.units.toString(), f.price.toString()])).toEqual([
      ["1000", "2.1"],
      ["500", "2.11"],
      ["250", "2.12"],
    ]);
    expect(note.totalUnits.toString()).toBe("1750");
  });

  it("allows one cent of rounding between fills and consideration", () => {
    // 3 x 1.234567 = 3.703701 -> printed consideration $3.70
    const note = parse({ fills: [["3", "1.234567"]], averagePrice: "1.234567", totalUnits: "3", consideration: "$3.70", brokerage: "$5.00", gst: "$0.45", total: "$8.70" });
    expect(note.consideration.toFixed(2)).toBe("3.70");
  });

  it("reads a sell, where net proceeds are consideration less brokerage", () => {
    const note = parse({ side: "sell", total: "$980.00" });
    expect(note.side).toBe("sell");
    expect(toTradeTransactionDraft(note).type).toBe("sell");
    expect(note.total.toFixed(2)).toBe("980.00");
  });

  const failures: Array<[string, SyntheticNoteOptions, RegExp]> = [
    ["fills that do not add up to total units", { totalUnits: "121" }, /fills add up to 120 units/],
    ["consideration that does not match the fills", { consideration: "$991.00", total: "$1,001.00" }, /fills are worth 990.00/],
    ["a total that does not equal consideration plus costs", { total: "$1,000.01" }, /does not equal consideration and costs/],
    ["a settlement date before the trade date", { settlement: "01/05/2025" }, /before trade date/],
    ["a date that is not dd/mm/yyyy", { date: "2025-05-02" }, /not dd\/mm\/yyyy/],
    ["an impossible date", { date: "31/02/2025", settlement: "06/05/2025" }, /./],
    ["a malformed dollar amount", { brokerage: "10.00" }, /not a dollar amount/],
    ["no fills", { fills: [] }, /no fills/],
    ["more than 12 fills", { fills: Array.from({ length: 13 }, () => ["1", "1.000000"] as [string, string]) }, /at most 12/],
    ["non-zero application money", { applicationMoney: "$5.00", total: "$1,005.00" }, /application money/],
    ["GST above brokerage", { gst: "$11.00" }, /GST/],
  ];
  it.each(failures)("rejects %s", (_name, options, message) => {
    expect(() => parse(options)).toThrow(TradeConfirmationError);
    expect(() => parse(options)).toThrow(message);
  });

  it("rejects a document that is not a trade confirmation", () => {
    const lines = groupIntoLines([{ text: "HOLDINGS STATEMENT", x: 20, y: 700, page: 1 }]);
    expect(() => parseCommsecTradeConfirmation(lines)).toThrow(/not recognised/);
  });

  it("rejects mixed buy and sell wording", () => {
    const texts = syntheticNote().map((t) => (t.text === "BUY" ? { ...t, text: "SELL" } : t));
    const lines = groupIntoLines(texts.map((t) => ({ ...t, page: 1 })));
    expect(() => parseCommsecTradeConfirmation(lines)).toThrow(/buy or a sell/);
  });
});

describe("parseCommsecTradeConfirmationPdf", () => {
  it("reads the synthetic note back out of a real PDF file", async () => {
    const note = await parseCommsecTradeConfirmationPdf(buildPdf(syntheticNote({ fills: [["60", "8.250000"], ["60", "8.250000"]] })));
    expect(toTradeTransactionDraft(note)).toMatchObject({ type: "buy", code: "XYZ", quantity: "120", amount: "990.00", fees: "10.00" });
    expect(note.fills).toHaveLength(2);
  });
});
