import { toDecimal, type Decimal } from "./decimal";
import { evaluateFormula, FormulaError, parseFormula, type Formula, type FormulaValue } from "./formula";

/**
 * A rough value of one share, checked the same way every time (D-172): each
 * method in its three cases, what each stress test does to each method, which
 * figure matters most, and how far the price must fall to be worth another
 * look. The caller writes the methods; this does the sums. Pure.
 */

export type Figures = Readonly<Record<string, FormulaValue>>;
/** A new value, or a change to the one there: times 0.8, plus 0.01. */
export type Change = { readonly to: FormulaValue } | { readonly times: Decimal } | { readonly plus: Decimal };
export type Changes = Readonly<Record<string, Change>>;

export interface ValueCheckInput {
  readonly price: Decimal;
  readonly figures: Figures;
  /** Named results worked out in order, for the methods and later steps to use. */
  readonly steps: readonly { readonly name: string; readonly formula: string }[];
  /** Each gives the value of one share. */
  readonly methods: readonly { readonly name: string; readonly formula: string }[];
  /** A figure that depends on the value itself, as a discount rate weighted by the market worth of the shares. */
  readonly solved?: { readonly name: string; readonly start: Decimal; /** May also use "value", what the first method gives. */ readonly formula: string };
  readonly bear: Changes;
  readonly bull: Changes;
  readonly tests: readonly { readonly name: string; readonly changes: Changes }[];
  /** The least gain worth a full case, as a fraction. */
  readonly bar: Decimal;
}

export interface CaseValue {
  /** By method, in the order given. */
  readonly values: readonly Decimal[];
  readonly mean: Decimal;
  /** The mean against the price, less one. */
  readonly gap: Decimal;
  /** Where the solved figure settled. */
  readonly solved: Decimal | null;
}

export interface TestResult extends CaseValue {
  readonly name: string;
  /** Methods the test did not move: it does not test them. */
  readonly untouched: readonly string[];
}

export interface FigureWeight {
  readonly figure: string;
  /** Change in the mean value when the figure is 10% higher, as a fraction of the mean. */
  readonly whenTenPercentHigher: Decimal;
  /** What the figure has to be for the mean to clear the bar at this price; null when no value from a fifth to five times it does. */
  readonly clearsTheBarAt: Decimal | null;
}

export interface ValueCheck {
  readonly bear: CaseValue;
  readonly base: CaseValue;
  readonly bull: CaseValue;
  /** Highest method over lowest, less one; null with one method or when a value is not above zero. */
  readonly methodsApart: Decimal | null;
  readonly tests: readonly TestResult[];
  /** The test with the lowest mean. */
  readonly worstTest: string | null;
  /** The price at which the base case clears the bar. */
  readonly lookAgainOnBase: Decimal;
  /** The price at which the base case and every test clear it. */
  readonly lookAgainOnWorstTest: Decimal | null;
  readonly weights: readonly FigureWeight[];
  /** Figures no method uses. */
  readonly unused: readonly string[];
}

const TENTH_UP = toDecimal("1.1");
const NAME = /^[A-Za-z_]\w{0,39}$/;
/** Enough halvings to place a figure within a millionth of itself. */
const HALVINGS = 24;
const SEARCH = [toDecimal("0.2"), toDecimal(5)] as const;

/** Rounds allowed for a figure that depends on the value to settle; most need under ten. */
const ROUNDS = 60;
const SETTLED = toDecimal("1e-10");
/** How much the answer may be taken to move with the guess when the next guess is made. */
const SLOPES = [toDecimal(-3), toDecimal("0.9")] as const;
const VALUE = "value";

const isList = (v: FormulaValue): v is readonly Decimal[] => Array.isArray(v);
const map = (v: FormulaValue, f: (x: Decimal) => Decimal): FormulaValue => (isList(v) ? v.map(f) : f(v));
const average = (values: readonly Decimal[]) => values.reduce((a, b) => a.plus(b), toDecimal(0)).dividedBy(values.length);

function changed(figures: Figures, changes: Changes, where: string): Figures {
  const out: Record<string, FormulaValue> = { ...figures };
  for (const [name, change] of Object.entries(changes)) {
    const old = Object.hasOwn(figures, name) ? figures[name]! : undefined;
    if (old === undefined) throw new FormulaError(`${where} changes "${name}", which is not among the figures.`);
    out[name] = "to" in change ? change.to : map(old, (x) => ("times" in change ? x.times(change.times) : x.plus(change.plus)));
  }
  return out;
}

export function checkValue(input: ValueCheckInput): ValueCheck {
  if (input.price.lessThanOrEqualTo(0)) throw new FormulaError("The price must be above zero.");
  if (input.methods.length === 0) throw new FormulaError("Give at least one method.");
  const known = new Set(Object.keys(input.figures));
  const parse = (name: string, formula: string): { name: string; formula: Formula } => {
    const parsed = parseFormula(formula);
    const missing = [...parsed.names].find((n) => !known.has(n));
    if (missing) throw new FormulaError(`"${name}" uses "${missing}", which is not among the figures or the steps before it.`);
    return { name, formula: parsed };
  };
  for (const name of known) if (!NAME.test(name)) throw new FormulaError(`"${name}" is not a usable name: letters, digits and _ only, up to 40.`);
  const solvedName = input.solved?.name;
  if (solvedName !== undefined) {
    if (!NAME.test(solvedName) || known.has(solvedName) || solvedName === VALUE) throw new FormulaError(`The solved figure "${solvedName}" needs a name of its own, of letters, digits and _.`);
    if (known.has(VALUE) || input.steps.some((s) => s.name === VALUE)) throw new FormulaError('"value" stands for what the first method gives when a figure is solved. Give your own figure or step another name.');
    known.add(solvedName);
  }
  const steps = input.steps.map((s) => {
    if (!NAME.test(s.name) || known.has(s.name)) throw new FormulaError(`The step "${s.name}" needs a name of its own, of letters, digits and _.`);
    const step = parse(s.name, s.formula);
    known.add(s.name);
    return step;
  });
  const methods = input.methods.map((m) => parse(m.name, m.formula));

  known.add(VALUE);
  const solve = input.solved && { ...input.solved, formula: parse(input.solved.name, input.solved.formula).formula };

  const run = (figures: Figures): CaseValue => {
    if (!solve) return runWith(figures, null).result;
    let guess = solve.start;
    let last: { guess: Decimal; miss: Decimal } | null = null;
    for (let i = 0; i < ROUNDS; i++) {
      const { result, all } = runWith(figures, guess);
      const answer = evaluateFormula(solve.formula, all.set(VALUE, result.values[0]!));
      if (isList(answer)) throw new FormulaError(`"${solve.name}" gives a list. It must give one number.`);
      const miss = answer.minus(guess);
      if (miss.abs().lessThanOrEqualTo(SETTLED.times(guess.abs().plus(SETTLED)))) return result;
      // How far the answer moves with the guess, from the last two; half way at first.
      const moved = last && !last.guess.equals(guess) ? miss.minus(last.miss).dividedBy(guess.minus(last.guess)).plus(1) : toDecimal(-1);
      const slope = moved.lessThan(SLOPES[0]) ? SLOPES[0] : moved.greaterThan(SLOPES[1]) ? SLOPES[1] : moved;
      last = { guess, miss };
      guess = guess.plus(miss.dividedBy(toDecimal(1).minus(slope)));
    }
    throw new FormulaError(`"${solve.name}" does not settle: each new value of the share moves it again. Give it as a figure instead.`);
  };

  const runWith = (figures: Figures, solved: Decimal | null): { result: CaseValue; all: Map<string, FormulaValue> } => {
    const all = new Map<string, FormulaValue>(Object.entries(figures));
    if (solve && solved) all.set(solve.name, solved);
    for (const s of steps) all.set(s.name, evaluateFormula(s.formula, all));
    const values = methods.map((m) => {
      const value = evaluateFormula(m.formula, all);
      if (isList(value)) throw new FormulaError(`The method "${m.name}" gives a list. It must give the value of one share.`);
      return value;
    });
    const mean = average(values);
    return { result: { values, mean, gap: mean.dividedBy(input.price).minus(1), solved }, all };
  };

  const base = run(input.figures);
  const tests = input.tests.map((t): TestResult => {
    const result = run(changed(input.figures, t.changes, `The test "${t.name}"`));
    return { name: t.name, ...result, untouched: methods.filter((_, i) => result.values[i]!.equals(base.values[i]!)).map((m) => m.name) };
  });
  const worst = tests.reduce<TestResult | null>((a, t) => (a === null || t.mean.lessThan(a.mean) ? t : a), null);
  const [low, high] = [base.values.reduce((a, b) => (b.lessThan(a) ? b : a)), base.values.reduce((a, b) => (b.greaterThan(a) ? b : a))];
  const barFactor = input.bar.plus(1);

  const used = new Set([...steps, ...methods, ...(solve ? [solve] : [])].flatMap((x) => [...x.formula.names]));
  return {
    bear: run(changed(input.figures, input.bear, "The bear case")),
    base,
    bull: run(changed(input.figures, input.bull, "The bull case")),
    methodsApart: base.values.length > 1 && low.greaterThan(0) ? high.dividedBy(low).minus(1) : null,
    tests,
    worstTest: worst?.name ?? null,
    lookAgainOnBase: base.mean.dividedBy(barFactor),
    lookAgainOnWorstTest: worst ? (worst.mean.lessThan(base.mean) ? worst : base).mean.dividedBy(barFactor) : null,
    weights: base.mean.isZero() ? [] : Object.keys(input.figures).filter((f) => used.has(f)).flatMap((f) => weightOf(f) ?? []).sort((a, b) => b.whenTenPercentHigher.abs().comparedTo(a.whenTenPercentHigher.abs())),
    unused: Object.keys(input.figures).filter((f) => !used.has(f)),
  };

  function weightOf(figure: string): FigureWeight | null {
    const own = input.figures[figure]!;
    const meanAt = (factor: Decimal): Decimal | null => {
      try {
        return run({ ...input.figures, [figure]: map(own, (x) => x.times(factor)) }).mean;
      } catch (error) {
        // Some values make no sense there, as a rate below the growth.
        if (error instanceof FormulaError) return null;
        throw error;
      }
    };
    const up = meanAt(TENTH_UP);
    if (!up || up.equals(base.mean)) return null;
    return { figure, whenTenPercentHigher: up.minus(base.mean).dividedBy(base.mean.abs()), clearsTheBarAt: isList(own) ? null : clearsAt(own, meanAt, up.greaterThan(base.mean)) };
  }

  /** Looks away from today's value on the side that raises the mean when it falls short, and on the other when it has room. */
  function clearsAt(own: Decimal, meanAt: (factor: Decimal) => Decimal | null, rises: boolean): Decimal | null {
    const target = input.price.times(barFactor);
    const clears = (factor: Decimal) => meanAt(factor)?.greaterThanOrEqualTo(target) ?? null;
    const now = base.mean.greaterThanOrEqualTo(target);
    let near = toDecimal(1);
    let far = now === rises ? SEARCH[0] : SEARCH[1];
    if (clears(far) !== !now) return null;
    for (let i = 0; i < HALVINGS; i++) {
      const middle = near.plus(far).dividedBy(2);
      if (clears(middle) === now) near = middle;
      else far = middle;
    }
    // The end that clears it.
    return own.times(now ? near : far);
  }
}
