import { describe, expect, it } from "vitest";
import { companyMatcher, normaliseCompanyName, type MatchableListing } from "./company-match";

const listing = (exchangeCode: string, ticker: string, name: string): MatchableListing => ({ id: `${exchangeCode}:${ticker}`, exchangeCode, ticker, name });

describe("normaliseCompanyName", () => {
  it.each([
    ["CSL LIMITED", "CSL"],
    ["Acme Defence Pty. Ltd.", "ACME DEFENCE"],
    ["The Example Co", "EXAMPLE"],
    ["Smith & Sons, Inc.", "SMITH AND SONS"],
    ["Société Générale S.A.", "SOCIETE GENERALE"],
    ["Limited", "LIMITED"],
  ])("%s becomes %s", (name, expected) => expect(normaliseCompanyName(name)).toBe(expected));
});

describe("companyMatcher", () => {
  const m = companyMatcher(
    [listing("ASX", "AAA", "ALPHA LIMITED"), listing("ASX", "BBB", "BETA GROUP LIMITED"), listing("NYSE", "TWN", "Twin Corp"), listing("ASX", "TWI", "TWIN LIMITED"), listing("NYSE", "PAR", "Parent Inc")],
    { "Child Works LLC": "NYSE:PAR", "Orphan Pty Ltd": "ASX:ZZZ" },
  );
  it("matches the whole name, whatever the legal ending", () => expect(m.match("Alpha Pty Ltd")?.ticker).toBe("AAA"));
  it("does not match part of a name", () => {
    expect(m.match("Alpha Plumbing Pty Ltd")).toBeNull();
    expect(m.match("Beta Limited")).toBeNull();
  });
  it("matches neither of two companies with one name", () => expect(m.match("TWIN PTY LTD")).toBeNull());
  it("finds a listed parent through its subsidiary", () => expect(m.match("CHILD WORKS, LLC")?.ticker).toBe("PAR"));
  it("ignores a subsidiary whose parent is not in the list", () => expect(m.match("Orphan Pty Ltd")).toBeNull());
});
