import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { Approval } from "./approval";
import { PhoneTable } from "./phone-table";
import { RollingNumber } from "./rolling-number";
import { ShareBar } from "./share-bar";

const html = renderToStaticMarkup;

describe("RollingNumber", () => {
  it("reads out the finished figure once and hides the turning digits", () => {
    const out = html(createElement(RollingNumber, { text: "−$1,204" }));
    expect(out).toContain('<span class="sr-only">−$1,204</span>');
    expect(out.match(/class="digit"/g)).toHaveLength(4);
    expect(out).toContain('aria-hidden="true"');
  });
  it("shows the right digits from the first moment", () => {
    const digits = [...html(createElement(RollingNumber, { text: "48.2%" })).matchAll(/--digit:(\d)/g)].map((m) => m[1]);
    expect(digits).toEqual(["4", "8", "2"]);
  });
});

describe("ShareBar", () => {
  it("never draws past either end", () => {
    const out = html(createElement(ShareBar, { label: "Mining", value: "130%", share: 130, was: -5 }));
    expect(out).toContain("scaleX(1)");
    expect(out).toContain("scaleX(0)");
  });
});

describe("PhoneTable", () => {
  it("offers to open only the rows that have more to show", () => {
    const out = html(
      createElement(PhoneTable, {
        label: "Years",
        columns: ["Year", "Income"],
        rows: [
          { id: "a", cells: ["2025", "1"], detail: "Why" },
          { id: "b", cells: ["2026", "2"] },
        ],
      }),
    );
    expect(out.match(/aria-expanded="false"/g)).toHaveLength(1);
  });
});

describe("Approval", () => {
  it("says nothing is done until the action has answered", () => {
    const out = html(createElement(Approval, { tag: "Decide", title: "A valuation", label: "Approve", doneLabel: "Approved", doneText: "Valuation approved", action: async (s) => s, fields: { id: "1" } }));
    expect(out).toContain("Approve</span>");
    expect(out).not.toContain("Approved");
    expect(out).toContain('name="id" value="1"');
  });
});
