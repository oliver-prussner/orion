import { describe, expect, it } from "vitest";
import { SECTORS } from "@/core/db/schema";
import { sectorForSic } from "./sic-sectors";

describe("sectorForSic", () => {
  it.each([
    ["3571", "Information Technology"], // electronic computers
    ["3674", "Information Technology"], // semiconductors
    ["7372", "Information Technology"], // prepackaged software
    ["2834", "Health Care"], // pharmaceutical preparations
    ["3841", "Health Care"], // surgical and medical instruments
    ["2080", "Consumer Staples"], // beverages
    ["2844", "Consumer Staples"], // perfumes and cosmetics
    ["5411", "Consumer Staples"], // grocery stores
    ["5331", "Consumer Discretionary"], // variety stores
    ["3711", "Consumer Discretionary"], // motor vehicles
    ["1311", "Energy"], // crude petroleum and natural gas
    ["2911", "Energy"], // petroleum refining
    ["1040", "Materials"], // gold and silver ores
    ["2810", "Materials"], // industrial inorganic chemicals
    ["3721", "Industrials"], // aircraft
    ["4011", "Industrials"], // railroads
    ["4953", "Industrials"], // refuse systems
    ["4813", "Communication Services"], // telephone communications
    ["7812", "Communication Services"], // film production
    ["4911", "Utilities"], // electric services
    ["6022", "Financials"], // state commercial banks
    ["6798", "Real Estate"], // REITs
    ["6512", "Real Estate"], // operators of buildings
    ["8731", "Health Care"], // biological research
    ["0100", "Consumer Staples"], // agricultural production, padded
  ])("SIC %s is %s", (sic, sector) => {
    expect(sectorForSic(sic)).toBe(sector);
  });

  it("gives no sector for unclassifiable codes or bad input", () => {
    expect(sectorForSic("9995")).toBeNull();
    expect(sectorForSic("8900")).toBeNull();
    expect(sectorForSic("7389")).toBeNull(); // business services not elsewhere classified: card networks, call centres
    expect(sectorForSic("")).toBeNull();
    expect(sectorForSic("abc")).toBeNull();
  });

  it("only ever returns one of Orion's sectors", () => {
    for (let code = 0; code <= 9999; code++) {
      const sector = sectorForSic(String(code).padStart(4, "0"));
      if (sector !== null) expect(SECTORS).toContain(sector);
    }
  });
});
