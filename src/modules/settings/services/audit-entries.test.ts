import { describe, expect, it } from "vitest";
import { actionLabel, actorLabel, contextText, entityLabel, fieldChanges, fieldName, parsePage } from "./audit-entries";

describe("audit entry labels", () => {
  it("turns stored field names into words", () => {
    expect(fieldName("displayName")).toBe("Display name");
    expect(fieldName("reporting_currency")).toBe("Reporting currency");
  });

  it("uses plain names and falls back to the stored text", () => {
    expect(entityLabel("watchlist_items")).toBe("Watchlist item");
    expect(entityLabel("new_things")).toBe("new things");
    expect(actionLabel("update")).toBe("Changed");
    expect(actorLabel("system")).toBe("Orion");
  });

  it("names Claude for drafts the connector created, and ollie for what was done with them", () => {
    expect(actorLabel("user", { action: "create", entityType: "score_drafts" })).toBe("Claude, through your connector");
    expect(actorLabel("user", { action: "update", entityType: "score_drafts" })).toBe("You");
    expect(actorLabel("user", { action: "create", entityType: "score_runs" })).toBe("You");
  });
});

describe("fieldChanges", () => {
  it("lists only changed fields on an update, ignoring updatedAt", () => {
    expect(
      fieldChanges(
        { name: "Banks", description: null, updatedAt: "2026-12-01T00:00:00Z" },
        { name: "Big banks", description: null, updatedAt: "2026-12-02T00:00:00Z" },
      ),
    ).toEqual([{ field: "name", before: "Banks", after: "Big banks" }]);
  });

  it("lists new values on a create and old values on a delete", () => {
    expect(fieldChanges(null, { units: "100", price: "1.50" })).toEqual([
      { field: "units", before: null, after: "100" },
      { field: "price", before: null, after: "1.50" },
    ]);
    expect(fieldChanges({ code: "ABC" }, null)).toEqual([{ field: "code", before: "ABC", after: null }]);
  });

  it("writes stored values in plain words and leaves out record ids", () => {
    const id = "7d61051b-04be-4fdc-abff-45a45f2fc1de";
    expect(fieldChanges({ status: "draft" }, { id, status: "published", publishedAt: "2026-12-29T21:02:03.000Z", kind: "price_convergence", weight: "0.59807307416077", held: true })).toEqual([
      { field: "status", before: "draft", after: "accepted" },
      { field: "publishedAt", before: null, after: "30 Dec 2026" },
      { field: "kind", before: null, after: "price convergence" },
      { field: "weight", before: null, after: "0.5981" },
      { field: "held", before: null, after: "Yes" },
    ]);
    expect(fieldChanges(null, { method: "dcf" })[0]?.after).toBe("Cash flows");
    expect(fieldChanges(null, { method: "risked_nav" })[0]?.after).toBe("Explorer");
    expect(fieldChanges({ fills: [{ units: 1 }] }, { fills: [{ units: 2 }] })).toEqual([{ field: "fills", before: "1 item", after: "1 item (changed)" }]);
    expect([contextText(null), contextText("connector"), contextText("publish"), contextText(`comparison set ${id} deleted`)]).toEqual(["", "", "accepted", "comparison set deleted"]);
  });

  it("counts lists and shortens long text", () => {
    const [change] = fieldChanges(null, { fills: [{ units: 1 }], note: "x".repeat(200) });
    expect(change).toEqual({ field: "fills", before: null, after: "1 item" });
    expect(fieldChanges(null, { note: "x".repeat(200) })[0]?.after).toHaveLength(118);
  });
});

describe("parsePage", () => {
  it("defaults to 1 for missing or bad values", () => {
    expect(parsePage(undefined)).toBe(1);
    expect(parsePage("0")).toBe(1);
    expect(parsePage("abc")).toBe(1);
    expect(parsePage("3")).toBe(3);
  });
});
