import { describe, expect, it } from "vitest";
import { findActiveModule, MODULES } from "@/app/_shell/modules";

describe("module registry", () => {
  it("lists the nine modules from PRODUCT_SPEC §2 with unique slugs and links", () => {
    expect(MODULES.map((m) => m.slug)).toEqual([
      "dashboard",
      "research",
      "chat",
      "portfolio",
      "comparisons",
      "valuation",
      "watchlists",
      "automations",
      "settings",
    ]);
    expect(new Set(MODULES.map((m) => m.href)).size).toBe(MODULES.length);
  });
});

describe("findActiveModule", () => {
  it.each([
    ["/", "dashboard"],
    ["/portfolio", "portfolio"],
    ["/portfolio/accounts/123", "portfolio"],
    ["/research/BHP", "research"],
  ])("maps %s to %s", (path, slug) => {
    expect(findActiveModule(path)?.slug).toBe(slug);
  });

  it("does not match a module by prefix alone", () => {
    expect(findActiveModule("/chatter")).toBeUndefined();
    expect(findActiveModule("/unknown")).toBeUndefined();
  });
});
