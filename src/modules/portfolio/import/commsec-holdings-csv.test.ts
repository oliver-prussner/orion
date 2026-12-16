import { describe, expect, it } from "vitest";
import { HoldingsCsvError, parseCommsecHoldingsCsv } from "./commsec-holdings-csv";
import { syntheticHoldingsCsv } from "./fixtures/synthetic-holdings";

describe("parseCommsecHoldingsCsv", () => {
  it("reads the date, each holding and the total, without the account number", () => {
    const h = parseCommsecHoldingsCsv(syntheticHoldingsCsv());
    expect(h.asOf).toBe("2025-06-30");
    expect(h.holdings.map((x) => [x.code, x.units.toString(), x.purchasePrice.toString(), x.marketValue.toFixed(2), x.register])).toEqual([
      ["XYZ", "1170", "2.68", "3510.00", "chess"],
      ["ABC", "10", "40", "490.00", "chess"],
    ]);
    expect(JSON.stringify(h)).not.toContain("0000000");
  });

  it.each([
    ["a total that does not add up", syntheticHoldingsCsv(undefined, "4000.01"), /add up to 4000.00/],
    ["changed column headings", syntheticHoldingsCsv().replace("Avail Units", "Units"), /column headings/],
    ["units that are not whole", syntheticHoldingsCsv(["XYZ,1170.5,2.680,3.000,0.010,0.33,374.40,11.94,4000.00,100,11.70"]), /whole number/],
    ["a short row", syntheticHoldingsCsv(["XYZ,1170,2.680,3.000,4000.00"]), /11 columns/],
    ["a missing date line", syntheticHoldingsCsv().replace(/"Share Holdings.*"\r\n/, ""), /As of/],
    ["a repeated code", syntheticHoldingsCsv(["XYZ,1,1.000,1.000,0,0,0,0,2000.00,50,0", "XYZ,1,1.000,1.000,0,0,0,0,2000.00,50,0"]), /appears twice/],
  ])("rejects %s", (_name, text, message) => {
    expect(() => parseCommsecHoldingsCsv(text)).toThrow(HoldingsCsvError);
    expect(() => parseCommsecHoldingsCsv(text)).toThrow(message);
  });
});
