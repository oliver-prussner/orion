import { describe, expect, it } from "vitest";
import { actionLabel, actorLabel, entityLabel, fieldChanges, fieldName, parsePage } from "./audit-entries";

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

  it("shows nested values as JSON and shortens long text", () => {
    const [change] = fieldChanges(null, { fills: [{ units: 1 }], note: "x".repeat(200) });
    expect(change).toEqual({ field: "fills", before: null, after: '[{"units":1}]' });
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
