import { describe, expect, it } from "vitest";
import { readableCompanyName } from "./company-name";

describe("readableCompanyName", () => {
  it.each([
    ["STEP ONE CLOTHING LIMITED", "Step One Clothing Limited"],
    ["CSL LIMITED", "CSL Limited"],
    ["NEXTDC LIMITED", "NEXTDC Limited"],
    ["WA1 RESOURCES LTD", "WA1 Resources Ltd"],
    ["EML PAYMENTS LIMITED", "EML Payments Limited"],
    ["AIR NEW ZEALAND LIMITED", "Air New Zealand Limited"],
    ["BANK OF QUEENSLAND LIMITED.", "Bank of Queensland Limited"],
    ["DOMINO'S PIZZA ENTERPRISES LIMITED", "Domino's Pizza Enterprises Limited"],
    ["MCMILLAN SHAKESPEARE LIMITED", "McMillan Shakespeare Limited"],
    ["BLUE OWL CAPITAL INC", "Blue Owl Capital Inc"],
    ["GR ENGINEERING SERVICES LIMITED", "GR Engineering Services Limited"],
    ["IES HOLDINGS, INC.", "IES Holdings, Inc."],
    ["SMITH (A.B.) & CO-OPERATIVE LTD", "Smith (A.B.) & Co-Operative Ltd"],
    ["RIO TINTO LIMITED", "Rio Tinto Limited"],
    ["ISHARES MSCI EAFE ETF", "iShares MSCI EAFE ETF"],
    ["Ishares S&p 500 Etf", "iShares S&P 500 ETF"],
    ["Global Metals And Mining Etf.", "Global Metals and Mining ETF"],
    ["Turquoise Vii Trust", "Turquoise VII Trust"],
    ["ZIP CO LIMITED..", "Zip Co Limited"],
    ["LAKE RESOURCES N.L.", "Lake Resources N.L."],
    ["Shinhan Card Co., Ltd.", "Shinhan Card Co., Ltd."],
    ["WOLVERINE WORLD WIDE INC /DE/", "Wolverine World Wide Inc"],
    ["AMARIN CORP PLC\\UK", "Amarin Corp PLC"],
    ["Idexx Laboratories Inc /de", "Idexx Laboratories Inc"],
    ["BOSTON OMAHA Corp", "Boston Omaha Corp"],
    ["Meritage Homes CORP", "Meritage Homes Corp"],
    ["JEOL LTD/ADR", "Jeol Ltd/ADR"],
    ["NVIDIA Corp", "NVIDIA Corp"],
    ["PENTAIR plc", "PENTAIR plc"],
    ["HMC Capital Limited", "HMC Capital Limited"],
    ["IDEXX Laboratories, Inc.", "IDEXX Laboratories, Inc."],
  ])("writes %s as %s", (name, expected) => expect(readableCompanyName(name)).toBe(expected));

  it("leaves a name that already has small letters, and one with none to change", () => {
    expect(readableCompanyName("NVIDIA Corporation")).toBe("NVIDIA Corporation");
    expect(readableCompanyName("BHP")).toBe("BHP");
  });

  it("gives the same name when run again", () => {
    const once = readableCompanyName("WISEWAY GROUP LIMITED");
    expect(readableCompanyName(once)).toBe(once);
  });
});
