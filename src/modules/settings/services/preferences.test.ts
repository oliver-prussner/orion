import { describe, expect, it } from "vitest";
import { isTimeZone, PreferencesInput, savedMessage, timeZoneOptions } from "./preferences";

describe("preferences input", () => {
  it("accepts a valid form and turns a blank name into null", () => {
    expect(PreferencesInput.parse({ displayName: "  ", reportingCurrency: "AUD", timeZone: "Australia/Sydney" })).toEqual({
      displayName: null,
      reportingCurrency: "AUD",
      timeZone: "Australia/Sydney",
    });
    expect(PreferencesInput.parse({ displayName: " Ollie ", reportingCurrency: "USD", timeZone: "UTC" }).displayName).toBe("Ollie");
  });

  it("refuses unknown currencies, lower-case codes and unknown time zones with plain messages", () => {
    const bad = (input: object) => PreferencesInput.safeParse(input).error?.issues[0]?.message;
    expect(bad({ displayName: "", reportingCurrency: "XYZ", timeZone: "UTC" })).toBe("Choose a currency from the list.");
    expect(bad({ displayName: "", reportingCurrency: "aud", timeZone: "UTC" })).toBe("Choose a currency from the list.");
    expect(bad({ displayName: "", reportingCurrency: "AUD", timeZone: "Mars/Olympus" })).toBe("Choose a time zone from the list.");
    expect(bad({ displayName: "x".repeat(81), reportingCurrency: "AUD", timeZone: "UTC" })).toBe("Use at most 80 characters for your name.");
  });
});

describe("time zones", () => {
  it("knows real IANA names and rejects others", () => {
    expect(isTimeZone("Australia/Perth")).toBe(true);
    expect(isTimeZone("")).toBe(false);
    expect(isTimeZone("Not/AZone")).toBe(false);
  });

  it("lists Sydney first and has no repeats", () => {
    const options = timeZoneOptions();
    expect(options[0]).toBe("Australia/Sydney");
    expect(new Set(options).size).toBe(options.length);
  });
});

describe("savedMessage", () => {
  it("names what changed", () => {
    expect(savedMessage([])).toBe("Nothing changed.");
    expect(savedMessage(["timeZone"])).toBe("Saved your time zone.");
    expect(savedMessage(["displayName", "reportingCurrency", "timeZone"])).toBe("Saved your name, reporting currency and time zone.");
  });
});
