import { describe, expect, it } from "vitest";
import { changesSinceAccepted, proposedChange } from "./proposed-change";

describe("proposedChange", () => {
  it("takes the summary from the sentence that says what the version changed", () => {
    expect(proposedChange("Acme rents out pallets. This version adds a court ruling. It also adds a decision due in March.")).toBe(
      "This version adds a court ruling. It also adds a decision due in March.",
    );
  });

  it("works when the summary opens with it", () => {
    expect(proposedChange("This version corrects the share price.")).toBe("This version corrects the share price.");
    expect(proposedChange("Made-up. This version only corrects a date.")).toBe("This version only corrects a date.");
  });

  it("gives nothing when the summary does not say", () => {
    expect(proposedChange("Acme expects sales to grow. The outlook has not been withdrawn.")).toBeNull();
    expect(proposedChange("Acme stands by its phone. Buyers say this version adds little.")).toBeNull();
  });
});

describe("changesSinceAccepted", () => {
  const v = (versionNumber: number, status: string, summary: string) => ({ versionNumber, status, summary });
  const v1 = v(1, "published", "Acme rents out pallets.");
  const v2 = v(2, "draft", "Acme rents out pallets. This version adds a court ruling.");

  it("is what the draft says it changed", () => {
    expect(changesSinceAccepted([v2, v1], 2)).toBe("This version adds a court ruling.");
  });

  it("puts skipped drafts together, newest first, and gives the summary of one that does not say (D-125)", () => {
    expect(changesSinceAccepted([v(4, "draft", "Not asked for."), v(3, "draft", "Acme now sells crates."), v2, v1], 3)).toBe(
      "Version 3: Its summary now says: Acme now sells crates.\n\nVersion 2: This version adds a court ruling.",
    );
  });

  it("is nothing for a first report, and never longer than the note may be", () => {
    expect(changesSinceAccepted([{ ...v2, versionNumber: 1 }], 1)).toBeNull();
    expect(changesSinceAccepted([v(3, "draft", "x".repeat(3000)), v(2, "draft", "y".repeat(3000)), v1], 3)).toHaveLength(4000);
  });
});
