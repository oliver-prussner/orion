import { describe, expect, it } from "vitest";
import { groupIntoLines } from "@/core/sources/pdf-text";
import { buildPdf } from "@/core/sources/testing/build-pdf";
import { parseCommsecStatementPdf, parseCommsecStatementTrades, statementTradeDrafts, StatementError } from "./commsec-statement";
import { DEFAULT_BLOCKS, syntheticStatement, type SyntheticStatementOptions } from "./fixtures/synthetic-statement";

const parse = (options?: SyntheticStatementOptions) =>
  parseCommsecStatementTrades(groupIntoLines(syntheticStatement(options).map((t) => ({ ...t, page: 1 }))));

const withRow = (blockIndex: number, rowIndex: number, cell: number, value: string) =>
  DEFAULT_BLOCKS.map((b, bi) =>
    bi !== blockIndex ? b : { ...b, rows: b.rows.map((r, ri) => (ri !== rowIndex ? r : r.map((c, ci) => (ci === cell ? value : c)))) },
  );

describe("parseCommsecStatementTrades", () => {
  it("reads every trade, oldest first, with the period and totals", () => {
    const statement = parse();
    expect(statement.periodStart).toBe("2024-07-01");
    expect(statement.periodEnd).toBe("2025-06-30");
    expect(statement.totalBuys.toFixed(2)).toBe("3115.00");
    expect(statementTradeDrafts(statement)).toEqual([
      { type: "buy", code: "XYZ", tradeDate: "2024-09-03", settlementDate: null, quantity: "50", price: "20", amount: "1000.00", fees: "0.00", currency: "AUD", externalReference: "commsec:200000001" },
      { type: "sell", code: "ABC", tradeDate: "2025-01-15", settlementDate: null, quantity: "10", price: "0.5", amount: "5.00", fees: "4.99", currency: "AUD", externalReference: "commsec:200000003" },
      { type: "buy", code: "XYZ", tradeDate: "2025-03-12", settlementDate: null, quantity: "1000", price: "2.105", amount: "2105.00", fees: "10.00", currency: "AUD", externalReference: "commsec:200000002" },
    ]);
    expect(statement.trades[0]!.securityName).toBe("EXAMPLE MINERALS LTD ORDINARY FULLY PAID");
  });

  it("reads the same statement from a PDF file", async () => {
    const statement = await parseCommsecStatementPdf(buildPdf(syntheticStatement()));
    expect(statement.trades).toHaveLength(3);
  });

  const failures: Array<[string, SyntheticStatementOptions, RegExp]> = [
    ["a year total that does not match the rows", { totalBuys: "$3,115.01" }, /Total Buys is 3115.01/],
    ["a sells total that does not match", { totalSells: "$0.00" }, /Total Sells/],
    ["a sub total that does not match", { blocks: [{ ...DEFAULT_BLOCKS[0]!, subTotal: ["$10.00", "$0.91", "$3,115.01"] }, DEFAULT_BLOCKS[1]!] }, /do not add up/],
    ["a row whose total is not trade value plus brokerage", { blocks: withRow(0, 0, 8, "$2,115.01") }, /total value does not equal/],
    ["a row whose units x price is far from trade value", { blocks: withRow(0, 0, 3, "$2.2000") }, /units x price/],
    ["a trade outside the statement period", { blocks: withRow(0, 1, 0, "03-Sep-2023") }, /outside the statement period/],
    ["an impossible date", { blocks: withRow(0, 1, 0, "31-Feb-2025") }, /impossible date/],
    ["an unrecognised line inside a table", { extraLines: [{ text: "Corporate action 10:1", afterRowOf: "200000002" }] }, /unexpected line in the XYZ table/],
    ["a repeated CNote", { blocks: withRow(0, 1, 7, "200000002"), totalBuys: "$3,115.00" }, /share a CNote/],
  ];
  it.each(failures)("rejects %s", (_name, options, message) => {
    expect(() => parse(options)).toThrow(StatementError);
    expect(() => parse(options)).toThrow(message);
  });

  it("rejects a document without a Transaction Summary table", () => {
    expect(() => parseCommsecStatementTrades(groupIntoLines([{ text: "Portfolio Valuation", x: 20, y: 700, page: 1 }]))).toThrow(/no "Transaction Summary"/);
  });

  it("rejects a table that never reaches its Sub Total", () => {
    // Drop the last block's whole Sub Total line (y = 458 in the synthetic layout).
    const texts = syntheticStatement().filter((t) => t.y !== 458);
    expect(() => parseCommsecStatementTrades(groupIntoLines(texts.map((t) => ({ ...t, page: 1 }))))).toThrow(/ABC table has no Sub Total/);
  });
});
