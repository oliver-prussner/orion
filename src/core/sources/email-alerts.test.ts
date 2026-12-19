import { describe, expect, it } from "vitest";
import { asxCodeIn, parseAlertEmail } from "./email-alerts";

// Made-up emails only: no real CommSec alert was available.
const commsec = "CommSec Alerts <alerts@example.commsec.com.au>";
const mail = (subject: string, text = "", from = commsec, links: string[] = []) => ({ from, subject, text, links });

describe("parseAlertEmail", () => {
  it("reads the alert kind from a CommSec subject", () => {
    expect(parseAlertEmail(mail("Market sensitive announcement: ABC (ASX:ABC) Quarterly Activities Report")).kind).toBe("announcement");
    expect(parseAlertEmail(mail("Price alert: XYZ has risen above $1.20")).kind).toBe("price");
    expect(parseAlertEmail(mail("Volume alert for XYZ")).kind).toBe("volume");
    expect(parseAlertEmail(mail("Ex-dividend alert: XYZ goes ex-div tomorrow")).kind).toBe("ex_dividend");
  });

  it("falls back to the text when the subject says only 'Alert'", () => {
    expect(parseAlertEmail(mail("Your CommSec alert", "A new announcement has been released for XYZ.")).kind).toBe("announcement");
  });

  it("calls a CommSec email it cannot place unknown, and any other sender an investor-relations email", () => {
    expect(parseAlertEmail(mail("Your 2026 market outlook is here!")).kind).toBe("unknown");
    expect(parseAlertEmail(mail("Example Mining (ASX:EXM) investor update", "", "Investor Relations <ir@example.com>")).kind).toBe("ir_email");
  });

  it("keeps the subject as the headline and picks the announcement link over unsubscribe links", () => {
    const parsed = parseAlertEmail(
      mail("Announcement: EXM Quarterly Cashflow Report", "", commsec, [
        "https://example.com/unsubscribe?id=1",
        "http://insecure.example.com/x",
        "https://www.asx.com.au/markets/trade-our-cash-market/announcements.exm",
      ]),
    );
    expect(parsed).toEqual({ kind: "announcement", code: "EXM", headline: "Announcement: EXM Quarterly Cashflow Report", link: "https://www.asx.com.au/markets/trade-our-cash-market/announcements.exm" });
  });
});

describe("asxCodeIn", () => {
  it("prefers a tagged code, then a bracketed one, then a single bare one", () => {
    expect(asxCodeIn("Update from Example Ltd (ASX: EXM)")).toBe("EXM");
    expect(asxCodeIn("Example Ltd (EXM) results")).toBe("EXM");
    expect(asxCodeIn("Price alert: EXM above $1")).toBe("EXM");
    expect(asxCodeIn("ASX ETF IPO news")).toBeNull();
  });

  it("returns null when more than one code is plausible", () => {
    expect(asxCodeIn("EXM and ABC both moved")).toBeNull();
    expect(asxCodeIn("ASX:EXM merger with ASX:ABC")).toBeNull();
  });
});
