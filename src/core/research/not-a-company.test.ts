import { describe, expect, it } from "vitest";
import { notACompany } from "./not-a-company";

describe("notACompany", () => {
  it.each([
    "AFG 2025-1NC TRUST IN RESPECT OF SERIES 2025-1NC",
    "ALLIED CREDIT ABS TRUST 2026-2P",
    "BLACKWATTLE SERIES RMBS TRUST NO.6",
    "DRIVER AUSTRALIA MASTER TRUST",
    "FIRSTMAC MORTGAGE FUNDING TRUST NO. 4 SERIES 1-2020",
    "LATITUDE AUSTRALIA CREDIT CARD LOAN NOTE TRUST",
    "LIBERTY PRIME SERIES 2021-1",
    "MA MONEY RESIDENTIAL SECURITISATION TRUST 2026-3",
    "PEPPER COMMERCIAL AND RESIDENTIAL SECURITIES TRUST NO. 2",
    "PEPPER SPARKZ TRUST NO.8",
    "RESIMAC SERIES 2024-1NC",
    "TURQUOISE VII TRUST",
  ])("%s is a loan pool", (name) => expect(notACompany(name)).toBe("loan_pool"));

  it.each(["Betashares Global Metals And Mining Etf.", "Montaka Global Investments Fund (hdgd) Active Etf"])("%s is a fund", (name) => expect(notACompany(name)).toBe("fund"));

  it.each(["Ordinary Fully Paid Deferred Settlement", "Cdi 25:1 Deferred Settlement", "Rights - Applications Close 16-dec-2026 Deferred"])("%s is a temporary line", (name) =>
    expect(notACompany(name)).toBe("temporary_line"),
  );

  it.each(["AUSTRALIAN COMMONWEALTH GOVERNMENT LOANS", "TREASURY CORPORATION OF VICTORIA"])("%s issues government bonds", (name) => expect(notACompany(name)).toBe("government_bonds"));

  // Real listed trusts and companies whose names come close to the rules.
  it.each([
    "CARINDALE PROPERTY TRUST",
    "SCENTRE GROUP TRUST 1 AND SCENTRE GROUP TRUST 2",
    "METRICS MASTER INCOME TRUST",
    "GRYPHON CAPITAL INCOME TRUST",
    "360 CAPITAL MORTGAGE REIT",
    "REEF CASINO TRUST",
    "PEPPER MONEY LIMITED",
    "RESIMAC GROUP LTD",
    "INFOTRUST LTD",
    "TREASURY WINE ESTATES LIMITED",
    "KINA SECURITIES LIMITED",
    "AUSTRALIAN BOND EXCHANGE HOLDINGS LIMITED",
    "AIMS PROPERTY SECURITIES FUND",
  ])("%s is kept", (name) => expect(notACompany(name)).toBeNull());
});
