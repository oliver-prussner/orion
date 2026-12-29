import { describe, expect, it } from "vitest";
import { proposedChange } from "./proposed-change";

describe("proposedChange", () => {
  it("takes the summary from the sentence that says what the version changed", () => {
    expect(proposedChange("Acme rents out pallets. This version adds a court ruling. It also adds a decision due in March.")).toBe(
      "This version adds a court ruling. It also adds a decision due in March.",
    );
  });

  it("works when the summary opens with it", () => {
    expect(proposedChange("This version corrects the share price.")).toBe("This version corrects the share price.");
  });

  it("gives nothing when the summary does not say", () => {
    expect(proposedChange("Acme expects sales to grow. The outlook has not been withdrawn.")).toBeNull();
    expect(proposedChange("Acme stands by its phone. Buyers say this version adds little.")).toBeNull();
  });
});
