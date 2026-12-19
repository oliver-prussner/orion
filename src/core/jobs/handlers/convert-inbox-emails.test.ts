import { describe, expect, it } from "vitest";
import { plainDate } from "@/core/finance";
import type { JobContext } from "../runner";
import { categoryFromHeadline, convertInboxEmailsHandler, decideEmail, type PendingEmail } from "./convert-inbox-emails";

// Made-up emails only.
const email = (over: Partial<PendingEmail> = {}): PendingEmail => ({
  id: "m1",
  from: "Alerts <alerts@example.com>",
  sentAt: new Date("2027-02-09T22:15:00Z"),
  sentOn: plainDate("2027-02-10"),
  kind: "announcement",
  code: "XYZ",
  securityId: "s1",
  headline: "XYZ: Half Year Results and Appendix 4D",
  link: "https://example.com/a.pdf",
  ...over,
});

describe("categoryFromHeadline", () => {
  it("reads the usual ASX announcement words", () => {
    expect(categoryFromHeadline("Proposed issue of securities")).toBe("capital");
    expect(categoryFromHeadline("Scheme booklet registered")).toBe("takeover");
    expect(categoryFromHeadline("FY27 guidance update")).toBe("guidance");
    expect(categoryFromHeadline("Quarterly Activities Report")).toBe("periodic_report");
    expect(categoryFromHeadline("Change in substantial holding")).toBe("ownership");
    expect(categoryFromHeadline("Becoming a substantial holder")).toBe("ownership");
    expect(categoryFromHeadline("Site visit photos")).toBe("other");
  });
});

describe("decideEmail", () => {
  it("makes a material results event from an announcement alert, keeping only the headline and link", () => {
    expect(decideEmail(email())).toEqual({
      action: "event",
      category: "results",
      materiality: "material",
      title: "XYZ: Half Year Results and Appendix 4D",
      sourceDescription: "CommSec alert email, 2027-02-10. Read the announcement itself before relying on it.",
      url: "https://example.com/a.pdf",
    });
  });

  it("names only the sender's domain for an investor relations email, and drops a non-https link", () => {
    const d = decideEmail(email({ kind: "ir_email", from: "Jane Citizen <jane@investors.example.com>", headline: "Site visit", link: "http://example.com" }));
    expect(d).toMatchObject({ action: "event", category: "other", materiality: "notable", url: null, sourceDescription: "Investor relations email from investors.example.com, 2027-02-10. Read the announcement itself before relying on it." });
  });

  it("sets price and volume alerts aside and leaves unreadable or unmatched emails waiting", () => {
    expect(decideEmail(email({ kind: "price" }))).toMatchObject({ action: "ignore" });
    expect(decideEmail(email({ kind: "volume" }))).toMatchObject({ action: "ignore" });
    expect(decideEmail(email({ kind: "unknown" }))).toMatchObject({ action: "wait" });
    expect(decideEmail(email({ securityId: null }))).toEqual({ action: "wait", reason: "No listed security with the ASX code XYZ." });
    expect(decideEmail(email({ kind: "ex_dividend", headline: "XYZ goes ex-dividend" }))).toMatchObject({ action: "event", category: "dividend", materiality: "notable" });
  });
});

describe("convertInboxEmailsHandler", () => {
  it("adds owned events, marks each email, and reports what waits", async () => {
    const converted: { id: string; eventId: string }[] = [];
    const ignored: string[] = [];
    const added: unknown[] = [];
    const handler = convertInboxEmailsHandler({
      users: async () => ["u1"],
      inboxFor: () => ({
        pending: async () => [email(), email({ id: "m2", kind: "price" }), email({ id: "m3", securityId: null })],
        markConverted: async (c) => void converted.push(...c),
        ignore: async (ids) => void ignored.push(...ids),
      }),
      eventsFor: () => ({
        addOwned: async (input, options) => {
          added.push({ input, options });
          return { id: "e1" } as never;
        },
      }),
    });
    const ctx = { job: {} as JobContext["job"], step: <T,>(_k: string, fn: () => Promise<T>) => fn() } as JobContext;
    expect(await handler(ctx)).toEqual({ converted: 1, ignored: 1, waiting: 1 });
    expect(converted).toEqual([{ id: "m1", eventId: "e1" }]);
    expect(ignored).toEqual(["m2"]);
    expect(added[0]).toMatchObject({ input: { securityIds: ["s1"], kind: "announcement", occurredOn: "2027-02-10" }, options: { actor: "system", details: { via: "email", inboxEmailId: "m1" } } });
  });
});
