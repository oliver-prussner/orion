import { describe, expect, it } from "vitest";
import { parseCompanyCodes } from "./company-codes";

describe("parseCompanyCodes", () => {
  it("reads bare ASX codes and exchange-prefixed codes in order", () => {
    expect(parseCompanyCodes("bhp, RIO\nnyse:fcx", 10)).toEqual({
      ok: true,
      codes: [
        { exchange: "ASX", ticker: "BHP" },
        { exchange: "ASX", ticker: "RIO" },
        { exchange: "NYSE", ticker: "FCX" },
      ],
    });
  });

  it("refuses bad codes, unknown exchanges, repeats and wrong counts", () => {
    expect(parseCompanyCodes("BHP, R!O", 10)).toMatchObject({ ok: false, message: expect.stringContaining("R!O") });
    expect(parseCompanyCodes("BHP LSE:RIO", 10)).toMatchObject({ ok: false, message: expect.stringContaining("LSE") });
    expect(parseCompanyCodes("BHP ASX:BHP", 10)).toMatchObject({ ok: false, message: "ASX:BHP is listed twice." });
    expect(parseCompanyCodes("BHP", 10)).toMatchObject({ ok: false, message: "Enter at least two companies." });
    expect(parseCompanyCodes("A B C", 2)).toMatchObject({ ok: false, message: "Compare at most 2 companies at a time." });
  });

  it("allows fewer typed codes when companies were ticked", () => {
    expect(parseCompanyCodes("BHP", 10, 0)).toEqual({ ok: true, codes: [{ exchange: "ASX", ticker: "BHP" }] });
    expect(parseCompanyCodes("", 10, 0)).toEqual({ ok: true, codes: [] });
  });
});
