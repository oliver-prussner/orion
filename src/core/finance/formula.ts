import { toDecimal, type Decimal } from "./decimal";

/**
 * Works out a written formula over named figures: `(sales * margin * (1 - tax)
 * * multiple - netDebt) / shares`. Claude writes the formula and this does the
 * arithmetic, exactly and the same way each time. It is a small calculator, not
 * a programming language: no assignments, loops or access to anything else.
 *
 * A figure is a number or a list of numbers, one a year. + - * / ^ work on both,
 * year by year; comparisons give 1 or 0.
 */

export type FormulaValue = Decimal | readonly Decimal[];

export class FormulaError extends Error {}

type Node =
  | { readonly kind: "number"; readonly value: Decimal }
  | { readonly kind: "name"; readonly name: string }
  | { readonly kind: "minus"; readonly of: Node }
  | { readonly kind: "op"; readonly op: string; readonly left: Node; readonly right: Node }
  | { readonly kind: "call"; readonly name: string; readonly args: readonly Node[] };

export interface Formula {
  readonly text: string;
  readonly root: Node;
  /** Every figure it uses. */
  readonly names: ReadonlySet<string>;
}

export const MAX_FORMULA_LENGTH = 600;
const MAX_LIST = 60;
const MAX_POWER = 200;
const LARGEST = toDecimal("1e30");
const ZERO = toDecimal(0);
const ONE = toDecimal(1);

const TOKEN = /\s*(?:(\d+(?:\.\d+)?)|([A-Za-z_]\w*)|(>=|<=|[-+*/^(),<>]))/y;

/** Loosest first. */
const LEVELS: readonly (readonly string[])[] = [[">", "<", ">=", "<="], ["+", "-"], ["*", "/"]];

export function parseFormula(text: string): Formula {
  if (text.length > MAX_FORMULA_LENGTH) throw new FormulaError(`A formula can be up to ${MAX_FORMULA_LENGTH} characters long. Split it into steps.`);
  const tokens: string[] = [];
  TOKEN.lastIndex = 0;
  for (let at = 0; text.slice(at).trim() !== ""; at = TOKEN.lastIndex) {
    const m = TOKEN.exec(text);
    if (!m) throw new FormulaError(`"${text}": cannot read "${text.slice(at).trim().slice(0, 12)}". Use names, numbers, + - * / ^, brackets and the listed functions.`);
    tokens.push(m[0].trim());
  }
  let i = 0;
  const names = new Set<string>();
  const fail = () => new FormulaError(`"${text}": ${i < tokens.length ? `"${tokens[i]}" is not expected here` : "it stops too early"}.`);
  const expect = (token: string) => {
    if (tokens[i] !== token) throw fail();
    i++;
  };
  const level = (n: number): Node => {
    if (n === LEVELS.length) return signed();
    let left = level(n + 1);
    while (LEVELS[n]!.includes(tokens[i]!)) {
      const op = tokens[i++]!;
      left = { kind: "op", op, left, right: level(n + 1) };
    }
    return left;
  };
  // -2 ^ 2 is -4, as on paper, and 2 ^ -1 is allowed.
  const signed = (): Node => {
    if (tokens[i] !== "-") return power();
    i++;
    return { kind: "minus", of: signed() };
  };
  const power = (): Node => {
    const left = atom();
    if (tokens[i] !== "^") return left;
    i++;
    return { kind: "op", op: "^", left, right: signed() };
  };
  const atom = (): Node => {
    const token = tokens[i];
    if (token === undefined) throw fail();
    if (token === "(") {
      i++;
      const inside = level(0);
      expect(")");
      return inside;
    }
    if (/^\d/.test(token)) {
      i++;
      return { kind: "number", value: toDecimal(token) };
    }
    if (!/^[A-Za-z_]/.test(token)) throw fail();
    i++;
    if (tokens[i] !== "(") {
      names.add(token);
      return { kind: "name", name: token };
    }
    if (!Object.hasOwn(FUNCTIONS, token)) throw new FormulaError(`"${text}": there is no function "${token}". There are ${Object.keys(FUNCTIONS).join(", ")}.`);
    i++;
    const args = [level(0)];
    while (tokens[i] === ",") {
      i++;
      args.push(level(0));
    }
    expect(")");
    return { kind: "call", name: token, args };
  };
  const root = level(0);
  if (i < tokens.length) throw fail();
  return { text, root, names };
}

const isList = (v: FormulaValue): v is readonly Decimal[] => Array.isArray(v);
const listOf = (v: FormulaValue): readonly Decimal[] => (isList(v) ? v : [v]);

function one(v: FormulaValue | undefined, what: string): Decimal {
  if (v === undefined) throw new FormulaError(`${what} is missing.`);
  if (isList(v)) throw new FormulaError(`${what} must be one number, not a list.`);
  return v;
}

function checked(v: Decimal): Decimal {
  if (!v.isFinite() || v.abs().greaterThan(LARGEST)) throw new FormulaError("The result is not a usable number.");
  return v;
}

function operate(op: string, a: Decimal, b: Decimal): Decimal {
  switch (op) {
    case "+":
      return a.plus(b);
    case "-":
      return a.minus(b);
    case "*":
      return checked(a.times(b));
    case "/":
      if (b.isZero()) throw new FormulaError("Division by zero.");
      return checked(a.dividedBy(b));
    case "^":
      if (b.abs().greaterThan(MAX_POWER)) throw new FormulaError(`Powers go up to ${MAX_POWER}.`);
      return checked(a.pow(b));
    case ">":
      return a.greaterThan(b) ? ONE : ZERO;
    case "<":
      return a.lessThan(b) ? ONE : ZERO;
    case ">=":
      return a.greaterThanOrEqualTo(b) ? ONE : ZERO;
    default:
      return a.lessThanOrEqualTo(b) ? ONE : ZERO;
  }
}

function each(op: string, a: FormulaValue, b: FormulaValue): FormulaValue {
  if (!isList(a) && !isList(b)) return operate(op, a, b);
  const length = isList(a) ? a.length : listOf(b).length;
  if (isList(a) && isList(b) && a.length !== b.length) throw new FormulaError(`Two lists of different lengths, ${a.length} and ${b.length}, cannot be combined.`);
  return Array.from({ length }, (_, i) => operate(op, isList(a) ? a[i]! : a, isList(b) ? b[i]! : b));
}

/**
 * Value of one share when options and warrants are used only where they pay:
 * each one below the value adds its shares and its exercise money. `pairs` is
 * count, price, count, price.
 */
export function valueWithWarrants(equity: Decimal, shares: Decimal, pairs: readonly Decimal[]): Decimal {
  if (shares.lessThanOrEqualTo(0)) throw new FormulaError("The share count must be above zero.");
  if (pairs.length % 2 !== 0) throw new FormulaError("perShare takes warrants in pairs: how many, then their exercise price.");
  const sorted = Array.from({ length: pairs.length / 2 }, (_, i) => ({ count: pairs[2 * i]!, price: pairs[2 * i + 1]! })).sort((a, b) => a.price.comparedTo(b.price));
  let [worth, count] = [equity, shares];
  // Cheapest first: each one used lowers the value towards its price, never below it.
  for (const w of sorted) {
    if (w.price.greaterThanOrEqualTo(worth.dividedBy(count))) break;
    worth = worth.plus(w.count.times(w.price));
    count = count.plus(w.count);
  }
  return worth.dividedBy(count);
}

const FUNCTIONS: Readonly<Record<string, (args: readonly FormulaValue[]) => FormulaValue>> = {
  min: (args) => args.flatMap(listOf).reduce((a, b) => (b.lessThan(a) ? b : a)),
  max: (args) => args.flatMap(listOf).reduce((a, b) => (b.greaterThan(a) ? b : a)),
  sum: (args) => args.flatMap(listOf).reduce((a, b) => a.plus(b), ZERO),
  last: ([list]) => listOf(list!).at(-1)!,
  if: ([when, yes, no]) => {
    if (yes === undefined || no === undefined) throw new FormulaError("if takes three parts: a comparison, the value when it holds, and the value when it does not.");
    return one(when, "The comparison in if").isZero() ? no : yes;
  },
  grow: ([start, rates]) => {
    let at = one(start, "The first part of grow");
    return listOf(rates ?? []).map((r) => (at = checked(at.times(r.plus(1)))));
  },
  pv: ([rate, flows, first]) => {
    if (flows === undefined) throw new FormulaError("pv takes a rate, the yearly amounts, and optionally how many years away the first one is.");
    const factor = one(rate, "The rate in pv").plus(1);
    if (factor.lessThanOrEqualTo(0)) throw new FormulaError("The rate in pv is too low.");
    const start = first === undefined ? ONE : one(first, "The first year in pv");
    return listOf(flows).reduce((total, flow, i) => total.plus(operate("/", flow, factor.pow(start.plus(i)))), ZERO);
  },
  forever: (args) => {
    const [flow, rate, growth] = ["amount", "rate", "growth"].map((what, i) => one(args[i], `The ${what} in forever`)) as [Decimal, Decimal, Decimal];
    if (rate.lessThanOrEqualTo(growth)) throw new FormulaError("forever needs a rate above its growth.");
    return flow.times(growth.plus(1)).dividedBy(rate.minus(growth));
  },
  perShare: ([equity, shares, ...warrants]) => valueWithWarrants(one(equity, "The equity in perShare"), one(shares, "The share count in perShare"), warrants.flatMap(listOf)),
};

export function evaluateFormula(formula: Formula, figures: ReadonlyMap<string, FormulaValue>): FormulaValue {
  const work = (node: Node): FormulaValue => {
    switch (node.kind) {
      case "number":
        return node.value;
      case "name": {
        const value = figures.get(node.name);
        if (value === undefined) throw new FormulaError(`There is no figure called "${node.name}".`);
        return value;
      }
      case "minus":
        return each("-", ZERO, work(node.of));
      case "op":
        return each(node.op, work(node.left), work(node.right));
      case "call": {
        const result = FUNCTIONS[node.name]!(node.args.map(work));
        if (listOf(result).length > MAX_LIST) throw new FormulaError(`A list can hold up to ${MAX_LIST} numbers.`);
        return result;
      }
    }
  };
  try {
    return work(formula.root);
  } catch (error) {
    if (error instanceof FormulaError && !error.message.startsWith('"')) throw new FormulaError(`"${formula.text}": ${error.message}`);
    throw error;
  }
}
