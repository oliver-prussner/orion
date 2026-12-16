import { addDays, compareDates, isAfter, isBefore, toDecimal, type CurrencyCode, type PlainDate } from "@/core/finance";
import { ProviderError } from "./errors";
import type {
  CorporateAction,
  CorporateActionsProvider,
  DateRange,
  FinancialStatement,
  FundamentalsProvider,
  FxProvider,
  FxQuote,
  PriceBar,
  PriceProvider,
  ProviderResult,
  ProviderSymbol,
} from "./types";
import { validateCorporateActions, validateFxQuotes, validatePriceBars, validateStatements } from "./validation";

export interface FakeSecurityData {
  readonly prices?: readonly PriceBar[];
  readonly statements?: readonly FinancialStatement[];
  readonly corporateActions?: readonly CorporateAction[];
}

export interface FakeProviderData {
  /** Keyed by provider symbol. */
  readonly securities?: Readonly<Record<string, FakeSecurityData>>;
  /** Keyed by "BASE/QUOTE". */
  readonly fx?: Readonly<Record<string, readonly FxQuote[]>>;
}

const inRange = (date: PlainDate, range: DateRange) => !isBefore(date, range.from) && !isAfter(date, range.to);

/**
 * In-memory provider for tests and local development. Implements every market
 * data interface from fixed data, so nothing depends on a live API (CLAUDE.md §7).
 * The data is made up and must never be shown as real.
 */
export class FakeMarketDataProvider implements PriceProvider, FxProvider, FundamentalsProvider, CorporateActionsProvider {
  readonly id = "fake";
  private readonly data: FakeProviderData;
  private readonly now: () => Date;

  constructor(data: FakeProviderData, options: { now?: () => Date } = {}) {
    this.data = data;
    this.now = options.now ?? (() => new Date());
  }

  private result<T>(data: T, request: string): ProviderResult<T> {
    return {
      data,
      provider: this.id,
      licence: "personal",
      retrievedAt: this.now(),
      raw: { request, contentType: "application/json", body: JSON.stringify(data) },
    };
  }

  private security(symbol: ProviderSymbol): FakeSecurityData {
    if (symbol.provider !== this.id) {
      throw new ProviderError(this.id, "unsupported", `symbol belongs to provider ${symbol.provider}`);
    }
    const found = this.data.securities?.[symbol.symbol];
    if (!found) throw new ProviderError(this.id, "not_found", `no security ${symbol.symbol}`);
    return found;
  }

  async getDailyPrices(symbol: ProviderSymbol, range: DateRange) {
    const bars = (this.security(symbol).prices ?? []).filter((b) => inRange(b.date, range));
    return this.result(validatePriceBars(this.id, bars, range), `prices ${symbol.symbol} ${range.from}..${range.to}`);
  }

  async getDailyFxRates(base: CurrencyCode, quote: CurrencyCode, range: DateRange) {
    const quotes = this.data.fx?.[`${base}/${quote}`];
    if (!quotes) throw new ProviderError(this.id, "not_found", `no FX series ${base}/${quote}`);
    const filtered = quotes.filter((q) => inRange(q.date, range));
    return this.result(validateFxQuotes(this.id, filtered, range), `fx ${base}/${quote} ${range.from}..${range.to}`);
  }

  async getFinancialStatements(symbol: ProviderSymbol) {
    const statements = this.security(symbol).statements ?? [];
    return this.result(validateStatements(this.id, statements), `statements ${symbol.symbol}`);
  }

  async getCorporateActions(symbol: ProviderSymbol, range: DateRange) {
    const actions = (this.security(symbol).corporateActions ?? [])
      .filter((a) => inRange(a.exDate, range))
      .toSorted((a, b) => compareDates(a.exDate, b.exDate));
    return this.result(validateCorporateActions(this.id, actions, range), `actions ${symbol.symbol} ${range.from}..${range.to}`);
  }
}

/**
 * Builds a made-up daily price series on weekdays between two dates, starting at
 * `start` and moving by `step` each day. Handy for fixtures.
 */
export function fakePriceSeries(options: {
  from: PlainDate;
  to: PlainDate;
  start: string;
  step: string;
  currency: CurrencyCode;
}): PriceBar[] {
  const bars: PriceBar[] = [];
  let price = toDecimal(options.start);
  const step = toDecimal(options.step);
  for (let d = options.from; !isAfter(d, options.to); d = addDays(d, 1)) {
    const weekday = new Date(`${d}T00:00:00Z`).getUTCDay();
    if (weekday === 0 || weekday === 6) continue;
    bars.push({
      date: d,
      open: price,
      high: price.plus(step.abs()),
      low: price.minus(step.abs()).isNegative() ? toDecimal(0) : price.minus(step.abs()),
      close: price,
      adjustedClose: price,
      volume: toDecimal(100000),
      currency: options.currency,
    });
    price = price.plus(step);
  }
  return bars;
}
