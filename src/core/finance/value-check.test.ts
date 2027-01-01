import { describe, expect, it } from "vitest";
import { toDecimal, type Decimal } from "./decimal";
import { evaluateFormula, FormulaError, parseFormula, valueWithWarrants, type FormulaValue } from "./formula";
import { checkValue, type ValueCheckInput } from "./value-check";

const d = (v: string | number) => toDecimal(typeof v === "number" ? String(v) : v);
const list = (...v: (string | number)[]) => v.map(d);
const work = (text: string, figures: Record<string, FormulaValue> = {}) => {
  const v = evaluateFormula(parseFormula(text), new Map(Object.entries(figures)));
  return Array.isArray(v) ? v.map(String) : String(v);
};

describe("formulas", () => {
  it("follows the usual order of sums", () => {
    expect(work("2 + 3 * 4 - 6 / 2")).toBe("11");
    expect(work("(2 + 3) * -4")).toBe("-20");
    expect(work("2 ^ 3 ^ 2")).toBe("512");
    expect(work("-2 ^ 2")).toBe("-4");
    expect(work("10 - 3 - 2")).toBe("5");
    expect(work("0.1 + 0.2")).toBe("0.3");
  });

  it("works year by year on lists", () => {
    expect(work("sales * margin - 1", { sales: list(100, 200), margin: d("0.1") })).toEqual(["9", "19"]);
    expect(work("a - b", { a: list(5, 6), b: list(1, 2) })).toEqual(["4", "4"]);
    expect(() => work("a - b", { a: list(5, 6), b: list(1) })).toThrow("different lengths");
  });

  it("discounts, grows and values the years after", () => {
    // 110/1.1 + 121/1.21 = 200; one year sooner, 220.
    expect(work("pv(0.1, f)", { f: list(110, 121) })).toBe("200");
    expect(work("pv(0.1, f, 0)", { f: list(110, 121) })).toBe("220");
    expect(work("grow(100, g)", { g: list("0.1", "-0.5") })).toEqual(["110", "55"]);
    // 100 x 1.02 / (0.10 - 0.02) = 1275.
    expect(work("forever(100, 0.1, 0.02)")).toBe("1275");
    expect(() => work("forever(100, 0.02, 0.02)")).toThrow("above its growth");
    expect(work("last(f) + sum(f) + max(f, 7) + min(3, f)", { f: list(1, 2) })).toBe("13");
    expect(work("if(2 > 1, 5, 6) + if(2 <= 1, 5, 6)")).toBe("11");
  });

  it("uses warrants only where they pay", () => {
    // 100m / 10m = 10. The 5.00 warrants: (100 + 10) / 12 = 9.1667. Those at 9.50 no longer pay.
    expect(valueWithWarrants(d(100), d(10), list(2, "9.5", 2, 5)).toDecimalPlaces(4).toString()).toBe("9.1667");
    // Paid for already: (100 + 0) / 12.
    expect(work("perShare(100, 10, 2, 0)")).toBe(String(d(100).dividedBy(12)));
    expect(work("perShare(-20, 10, 2, 5)")).toBe("-2");
    expect(() => work("perShare(100, 10, 2)")).toThrow("pairs");
  });

  it("refuses what it cannot read or work out, naming the formula", () => {
    expect(() => parseFormula("a +")).toThrow("stops too early");
    expect(() => parseFormula("a b")).toThrow('"b" is not expected here');
    expect(() => parseFormula("process.exit(1)")).toThrow("cannot read");
    expect(() => parseFormula("constructor(1)")).toThrow("no function");
    expect(() => parseFormula("toString(1)")).toThrow("no function");
    expect(() => work("a / 0", { a: d(1) })).toThrow('"a / 0": Division by zero');
    expect(() => work("9 ^ 201")).toThrow("Powers go up to");
    expect(() => work("(0 - 1) ^ 0.5")).toThrow("not a usable number");
    expect(() => work("a")).toThrow(FormulaError);
  });
});

describe("checkValue", () => {
  const input = (more: Partial<ValueCheckInput> = {}): ValueCheckInput => ({
    price: d(10),
    figures: { profit: d(20), multiple: d(10), netDebt: d(50), shares: d(10), assets: d(130) },
    steps: [{ name: "firm", formula: "profit * multiple" }],
    methods: [
      { name: "multiple", formula: "(firm - netDebt) / shares" },
      { name: "assets", formula: "assets / shares" },
    ],
    bear: { multiple: { to: d(7) }, assets: { times: d("0.8") } },
    bull: { multiple: { plus: d(3) } },
    tests: [
      { name: "profit down a quarter", changes: { profit: { times: d("0.75") } } },
      { name: "new shares sold", changes: { shares: { to: d("12.5") } } },
    ],
    bar: d("0.4"),
    ...more,
  });
  const text = (c: { values: readonly Decimal[]; mean: Decimal; gap: Decimal }) => [c.values.map(String), String(c.mean), String(c.gap)];

  it("values each case by each method, against the price", () => {
    const r = checkValue(input());
    // (20 x 10 - 50) / 10 = 15 and 130 / 10 = 13.
    expect(text(r.base)).toEqual([["15", "13"], "14", "0.4"]);
    expect(text(r.bear)).toEqual([["9", "10.4"], "9.7", "-0.03"]);
    expect(text(r.bull)).toEqual([["21", "13"], "17", "0.7"]);
    expect(r.methodsApart!.toDecimalPlaces(4).toString()).toBe("0.1538");
    expect(r.lookAgainOnBase.toString()).toBe("10");
  });

  it("says which method a test left alone, and sets the price by the worst test", () => {
    const r = checkValue(input());
    // (15 x 10 - 50) / 10 = 10, assets still 13; 150 / 12.5 = 12 and 130 / 12.5 = 10.4.
    expect(r.tests.map((t) => [t.name, String(t.mean), t.untouched])).toEqual([
      ["profit down a quarter", "11.5", ["assets"]],
      ["new shares sold", "11.2", []],
    ]);
    expect(r.worstTest).toBe("new shares sold");
    expect(r.lookAgainOnWorstTest!.toString()).toBe("8");
  });

  it("ranks the figures and finds where each clears the bar", () => {
    const r = checkValue(input({ price: d(12), figures: { ...input().figures, spare: d(1) } }));
    expect(r.weights.map((w) => w.figure)).toEqual(["shares", "profit", "multiple", "assets", "netDebt"]);
    const profit = r.weights.find((w) => w.figure === "profit")!;
    // 22 x 10 is 1 a share more on 14, over two methods.
    expect(profit.whenTenPercentHigher.toDecimalPlaces(4).toString()).toBe("0.0714");
    // The bar is 16.8: the first method must give 20.6, a profit of 25.6.
    expect(profit.clearsTheBarAt!.toDecimalPlaces(3).toString()).toBe("25.6");
    // Fewer shares, not more: 280 / 16.8 / 2 = 8.333.
    expect(r.weights[0]!.clearsTheBarAt!.toDecimalPlaces(3).toString()).toBe("8.333");
    // Even a fifth of the debt falls short.
    expect(r.weights.at(-1)!.clearsTheBarAt).toBeNull();
    expect(r.unused).toEqual(["spare"]);
  });

  describe("a rate that depends on the value itself", () => {
    // Profit 10 a year for ever, debt 40 at 5%, shares at 12%, ten shares.
    // rate = (0.12 x 10 x value + 0.05 x 40) / (10 x value + 40), firm = 10 / rate.
    // Then 10 = 1.2 x value + 2, so value = 6.6667 and rate = 10 / 106.6667 = 0.09375.
    const wacc = (more: Partial<ValueCheckInput> = {}) =>
      input({
        price: d(5),
        figures: { profit: d(10), debt: d(40), own: d("0.12"), lent: d("0.05"), shares: d(10), book: d(60) },
        steps: [{ name: "firm", formula: "profit / rate" }],
        methods: [{ name: "cash", formula: "(firm - debt) / shares" }, { name: "book", formula: "book / shares" }],
        solved: { name: "rate", start: d("0.1"), formula: "(own * shares * value + lent * debt) / (shares * value + debt)" },
        bear: { profit: { to: d(8) } },
        bull: {},
        tests: [{ name: "book falls", changes: { book: { times: d("0.5") } } }],
        ...more,
      });

    it("settles in every case, and says where", () => {
      const r = checkValue(wacc());
      expect(r.base.solved!.toDecimalPlaces(8).toString()).toBe("0.09375");
      expect(r.base.values[0]!.toDecimalPlaces(6).toString()).toBe("6.666667");
      // 8 = 1.2 x value + 2: value 5, rate 8 / 90.
      expect(r.bear.values[0]!.toDecimalPlaces(6).toString()).toBe("5");
      expect(r.bear.solved!.toDecimalPlaces(6).toString()).toBe("0.088889");
      // Rests on the first method, so a test of the second leaves the first alone.
      expect(r.tests[0]!.untouched).toEqual(["cash"]);
      expect(r.unused).toEqual([]);
      expect(r.weights.map((w) => w.figure)).toContain("own");
    });

    it("refuses one that never settles, and a name already in use", () => {
      expect(() => checkValue(wacc({ solved: { name: "rate", start: d("0.1"), formula: "rate + 1" } }))).toThrow("does not settle");
      expect(() => checkValue(wacc({ solved: { name: "debt", start: d(1), formula: "1" } }))).toThrow("a name of its own");
      expect(() => checkValue(input({ methods: [{ name: "m", formula: "value" }] }))).toThrow('"m" uses "value"');
    });
  });

  it("refuses names it does not know instead of guessing", () => {
    expect(() => checkValue(input({ methods: [{ name: "m", formula: "profitt * 2" }] }))).toThrow('"m" uses "profitt"');
    expect(() => checkValue(input({ bear: { sales: { times: d(2) } } }))).toThrow('The bear case changes "sales"');
    expect(() => checkValue(input({ steps: [{ name: "profit", formula: "1" }] }))).toThrow("a name of its own");
    expect(() => checkValue(input({ methods: [{ name: "m", formula: "assets * 2" }, { name: "l", formula: "assets" }], figures: { ...input().figures, assets: list(1, 2) } }))).toThrow("gives a list");
    expect(() => checkValue(input({ price: d(0) }))).toThrow("above zero");
  });
});
