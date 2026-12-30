import { describe, expect, it } from "vitest";
import { ORION_TOOLS, runTool, type ToolContext } from "@/core/ai/tools";

// Made-up figures. The tool reads no data, so it needs no database.
const context = { db: null, userId: "00000000-0000-4000-8000-0000000f7201", origin: "https://orion.example", now: new Date("2027-01-20T01:00:00Z") } as unknown as ToolContext;
const call = (input: unknown) => runTool(ORION_TOOLS.find((t) => t.name === "check_rough_value")!, context, input);
const INPUT = {
  price: 4,
  figures: { cash: 10, growth: [0.1, 0.1, 0.1], r: 0.1, netDebt: 20, shares: 20, profit: 9, multiple: 14 },
  steps: [
    { name: "flows", formula: "grow(cash, growth)" },
    { name: "firm", formula: "pv(r, flows) + forever(last(flows), r, 0) / (1 + r) ^ 3" },
  ],
  methods: [
    { name: "cash flows", formula: "perShare(firm - netDebt, shares, 5, 2)" },
    { name: "peers", formula: "profit * multiple / shares" },
  ],
  bear: { growth: [0, 0, 0], multiple: "x0.5" },
  bull: { r: "-0.02", multiple: 18 },
  tests: [{ name: "rate a point higher", changes: { r: "+0.01" } }, { name: "both worse", changes: { cash: "x0.8", profit: "x0.8" } }],
};

describe("check_rough_value (D-172)", () => {
  it("does the sums and names what a test did not touch", async () => {
    // Flows 11, 12.1, 13.31 are worth 30; 133.1 / 1.331 = 100 after. (130 - 20 + 10) / 25 = 4.8; peers 126 / 20 = 6.3.
    expect(await call(INPUT)).toMatchObject({
      ok: true,
      result: {
        base: { value: "5.55", againstPrice: "38.8%", clearsTheBar: false, byMethod: { "cash flows": "4.8", peers: "6.3" } },
        // Level 10 a year at 10% is 100: (100 - 20 + 10) / 25 = 3.6; peers 3.15.
        bear: { value: "3.375" },
        methodsApart: "31.3%",
        tests: [{ test: "rate a point higher", untouched: ["peers"] }, { test: "both worse", byMethod: { "cash flows": "3.76", peers: "5.04" } }],
        worstTest: "both worse",
        lookAgainOnBase: "3.8811",
        lookAgainOnWorstTest: "3.0769",
      },
    });
  });

  it("answers a mistake in plain words", async () => {
    expect(await call({ ...INPUT, methods: [{ name: "peers", formula: "profit * multiples" }] })).toMatchObject({ ok: false, message: expect.stringContaining('"multiples"') });
    expect(await call({ ...INPUT, tests: [{ name: "bad", changes: { r: "10%" } }] })).toMatchObject({ ok: false });
  });
});
