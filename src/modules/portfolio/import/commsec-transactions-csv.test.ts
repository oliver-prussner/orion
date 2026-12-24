import { describe, expect, it } from "vitest";
import { parseCommsecTransactionsCsv, TransactionsCsvError } from "./commsec-transactions-csv";

// Made-up rows in CommSec's layout; no real account data.
const HEADER = "Date,Reference,Details,Debit($),Credit($),Balance($)";
const file = (...rows: string[]) => [HEADER, ...rows].join("\r\n") + "\r\n";

describe("parseCommsecTransactionsCsv", () => {
  it("reads buys and sells, works out brokerage and skips cash rows", () => {
    const parsed = parseCommsecTransactionsCsv(
      file(
        "20/06/2026,C200000003,S 50 ABC @ 12.000000  ,,590.00,1600.00",
        "19/06/2026,R300000001,Direct Transfer 000000 00000000 Drawer TEST,,500.00,1010.00",
        "15/05/2026,C200000001,B 100 ABC @ 7.810000  ,791.00,,510.00",
        "15/05/2026,C200000002,B 10000 XY8 @ 0.140000  ,1410.00,,1301.00",
      ),
    );
    expect(parsed.otherRows).toBe(1);
    expect(parsed.trades).toEqual([
      { type: "buy", code: "ABC", tradeDate: "2026-05-15", settlementDate: null, quantity: "100", price: "7.81", amount: "781.00", fees: "10.00", currency: "AUD", externalReference: "commsec:200000001" },
      { type: "buy", code: "XY8", tradeDate: "2026-05-15", settlementDate: null, quantity: "10000", price: "0.14", amount: "1400.00", fees: "10.00", currency: "AUD", externalReference: "commsec:200000002" },
      { type: "sell", code: "ABC", tradeDate: "2026-06-20", settlementDate: null, quantity: "50", price: "12", amount: "600.00", fees: "10.00", currency: "AUD", externalReference: "commsec:200000003" },
    ]);
  });

  it.each([
    ["other headings", "Date,Details,Amount\n1/1/2026,x,1", /column headings/],
    ["a trade without a C reference", file("15/05/2026,R1,B 1 ABC @ 1.00,11.00,,0"), /without a contract note reference/],
    ["cash less than units times price", file("15/05/2026,C1,B 100 ABC @ 2.00,150.00,,0"), /does not cover/],
    ["an American date", file("05/15/2026,C1,B 1 ABC @ 1.00,11.00,,0"), /not a real date/],
    ["a repeated contract note", file("15/05/2026,C1,B 1 ABC @ 1.00,11.00,,0", "16/05/2026,C1,B 1 ABC @ 1.00,11.00,,0"), /share a contract note/],
    ["no trades", file("19/06/2026,R3,Direct Transfer,,500.00,1010.00"), /no trades/],
  ])("refuses %s", (_name, text, message) => {
    expect(() => parseCommsecTransactionsCsv(text)).toThrow(TransactionsCsvError);
    expect(() => parseCommsecTransactionsCsv(text)).toThrow(message);
  });
});
