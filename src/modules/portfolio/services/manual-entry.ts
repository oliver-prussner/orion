import { z } from "zod";
import type { NewTransaction, PortfolioRepository, TransactionRow } from "@/core/db/repositories/portfolio";
import type { SecurityMasterRepository } from "@/core/db/repositories/securities";
import { Rounding, toDecimal } from "@/core/finance";

/**
 * Manual transactions (issues #26, #27, #28): everything a broker import does
 * not cover, such as cash movements, dividends with franking, splits and
 * scrip-for-scrip takeovers, capital returns, demergers, bonus issues and
 * dividend reinvestment (DRP). A bonus issue is stored as a split (no cost
 * change); a DRP as the dividend plus a buy of the allotted units at the DRP
 * price with no brokerage, saved together. Exercised rights are a buy at the
 * offer price. Input arrives as form strings and is validated
 * here; the database's shape checks are a second line of defence.
 */

const PLAIN_DECIMAL = /^\d+(\.\d+)?$/;
const decimal = (label: string) =>
  z
    .string()
    .trim()
    .regex(PLAIN_DECIMAL, `${label} must be a number like 12.34 (no $ or commas).`);
// Guarded so a badly formatted value reports only the format message.
const positive = (label: string) => decimal(label).refine((v) => !PLAIN_DECIMAL.test(v) || toDecimal(v).greaterThan(0), `${label} must be more than zero.`);
const optionalDecimal = (label: string) =>
  z
    .string()
    .optional()
    .transform((v) => (v?.trim() ? v.trim() : undefined))
    .pipe(decimal(label).optional());
/** Optional form text: missing or blank becomes undefined. */
const optionalText = <T extends z.ZodType<unknown, string>>(schema: T) =>
  z
    .string()
    .optional()
    .transform((v) => (v?.trim() ? v.trim() : undefined))
    .pipe(schema.optional());
const date = (label: string) => z.string().trim().regex(/^\d{4}-\d{2}-\d{2}$/, `${label} must be a date.`);
const code = z
  .string()
  .trim()
  .toUpperCase()
  .regex(/^[A-Z0-9]{2,6}$/, "Use the ASX code, e.g. VAS.");

const base = {
  accountId: z.uuid(),
  tradeDate: date("Date"),
  notes: optionalText(z.string().max(500)),
};

export const ManualTransactionInput = z.discriminatedUnion("type", [
  z.object({
    ...base,
    type: z.enum(["buy", "sell"]),
    code,
    securityName: optionalText(z.string().max(120)),
    quantity: positive("Units"),
    price: decimal("Price"),
    fees: optionalDecimal("Brokerage"),
    settlementDate: optionalText(date("Settlement date")),
    reference: optionalText(z.string().max(40)),
  }),
  z.object({ ...base, type: z.enum(["deposit", "withdrawal", "interest", "fee"]), amount: positive("Amount") }),
  z
    .object({
      ...base,
      type: z.literal("dividend"),
      code,
      securityName: optionalText(z.string().max(120)),
      amount: positive("Cash received"),
      frankingPercent: optionalDecimal("Franked %").refine((v) => v === undefined || toDecimal(v).lessThanOrEqualTo(100), "Franked % is at most 100."),
      frankingCredit: optionalDecimal("Franking credit"),
      withholdingTax: optionalDecimal("Withholding tax"),
      exDate: optionalText(date("Ex-dividend date")),
    })
    .refine((d) => d.exDate === undefined || d.exDate <= d.tradeDate, {
      message: "The ex-dividend date is on or before the payment date.",
      path: ["exDate"],
    })
    .refine((d) => d.frankingCredit === undefined || d.frankingPercent !== undefined, {
      message: "Enter the franked % with the franking credit.",
      path: ["frankingPercent"],
    }),
  z.object({ ...base, type: z.literal("split"), code, splitFrom: positive("Old shares"), splitTo: positive("New shares") }),
  z
    .object({
      ...base,
      type: z.literal("takeover"),
      code,
      quantity: positive("Units given up"),
      relatedCode: code,
      relatedSecurityName: optionalText(z.string().max(120)),
      relatedQuantity: positive("Units received"),
      cash: optionalDecimal("Cash received"),
      valuePerShare: optionalDecimal("Value per share received"),
    })
    .refine((t) => t.code !== t.relatedCode, { message: "The two securities must differ.", path: ["relatedCode"] })
    .refine((t) => !t.cash || toDecimal(t.cash).isZero() || (t.valuePerShare !== undefined && toDecimal(t.valuePerShare).greaterThan(0)), {
      message: "With cash, enter the value per share received (the closing price on the implementation date) so the cost base can be split.",
      path: ["valuePerShare"],
    }),
  z.object({ ...base, type: z.literal("bonus"), code, bonusHeld: positive("Shares held"), bonusReceived: positive("Bonus shares") }),
  z.object({
    ...base,
    type: z.literal("drp"),
    code,
    amount: positive("Dividend"),
    frankingPercent: optionalDecimal("Franked %").refine((v) => v === undefined || toDecimal(v).lessThanOrEqualTo(100), "Franked % is at most 100."),
    frankingCredit: optionalDecimal("Franking credit"),
    quantity: positive("Units allotted"),
    price: positive("DRP price"),
  }),
  z.object({ ...base, type: z.literal("capital_return"), code, amount: positive("Amount returned") }),
  z.object({ ...base, type: z.literal("rights_sale"), code, amount: positive("Amount received") }),
  z
    .object({
      ...base,
      type: z.literal("demerger"),
      code,
      relatedCode: code,
      relatedSecurityName: optionalText(z.string().max(120)),
      relatedQuantity: positive("Units received"),
      costBasePercent: decimal("Cost base moved %").refine(
        (v) => !PLAIN_DECIMAL.test(v) || toDecimal(v).lessThanOrEqualTo(100),
        "Cost base moved % is at most 100.",
      ),
      /** Checkbox: "on" when demerger roll-over was NOT chosen (roll-over is the usual case). */
      noRollover: z.string().optional(),
    })
    .refine((t) => t.code !== t.relatedCode, { message: "The two securities must differ.", path: ["relatedCode"] }),
]);
export type ManualTransactionInput = z.infer<typeof ManualTransactionInput>;

export class ManualEntryError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ManualEntryError";
  }
}

export interface ManualEntryDeps {
  portfolio: PortfolioRepository;
  securities: SecurityMasterRepository;
}

export async function addManualTransaction(deps: ManualEntryDeps, userId: string, input: ManualTransactionInput): Promise<TransactionRow> {
  const account = await deps.portfolio.getAccount(input.accountId);
  if (!account) throw new ManualEntryError("Account not found.");
  const currency = account.baseCurrency;
  const resolve = (ticker: string, name: string | undefined) => resolveSecurity(deps, userId, ticker, name);
  const common = { accountId: input.accountId, tradeDate: input.tradeDate, currency, notes: input.notes };

  let row: NewTransaction;
  switch (input.type) {
    case "buy":
    case "sell": {
      if (input.settlementDate && input.settlementDate < input.tradeDate) throw new ManualEntryError("Settlement date is before the trade date.");
      row = {
        ...common,
        type: input.type,
        securityId: await resolve(input.code, input.securityName),
        quantity: input.quantity,
        price: input.price,
        // Consideration as a contract note shows it: units x price, to the cent.
        amount: toDecimal(input.quantity).times(input.price).toDecimalPlaces(2, Rounding.halfUp).toFixed(2),
        fees: input.fees ?? "0",
        settlementDate: input.settlementDate,
        externalReference: input.reference ? `manual:${input.reference}` : undefined,
      };
      break;
    }
    case "deposit":
    case "withdrawal":
    case "interest":
    case "fee":
      row = { ...common, type: input.type, amount: input.amount };
      break;
    case "dividend":
      row = {
        ...common,
        type: "dividend",
        securityId: await resolve(input.code, input.securityName),
        amount: input.amount,
        frankingPercent: input.frankingPercent,
        frankingCredit: input.frankingCredit,
        withholdingTax: input.withholdingTax,
        exDate: input.exDate,
      };
      break;
    case "split":
      row = { ...common, type: "split", securityId: await resolve(input.code, undefined), splitFrom: input.splitFrom, splitTo: input.splitTo };
      break;
    case "takeover":
      row = {
        ...common,
        type: "takeover",
        securityId: await resolve(input.code, undefined),
        quantity: input.quantity,
        relatedSecurityId: await resolve(input.relatedCode, input.relatedSecurityName),
        relatedQuantity: input.relatedQuantity,
        ...(input.cash && !toDecimal(input.cash).isZero() ? { amount: input.cash } : {}),
        ...(input.valuePerShare && toDecimal(input.valuePerShare).greaterThan(0) ? { price: input.valuePerShare } : {}),
      };
      break;
    case "bonus": {
      // 1 bonus for every 4 held: 4 shares become 5.
      const to = toDecimal(input.bonusHeld).plus(input.bonusReceived).toFixed();
      row = { ...common, type: "split", securityId: await resolve(input.code, undefined), splitFrom: input.bonusHeld, splitTo: to, notes: input.notes ?? "Bonus issue" };
      break;
    }
    case "drp": {
      const securityId = await resolve(input.code, undefined);
      const [, buy] = await deps.portfolio.addTransactions(
        [
          { ...common, type: "dividend", securityId, amount: input.amount, frankingPercent: input.frankingPercent, frankingCredit: input.frankingCredit, notes: input.notes ?? "Reinvested (DRP)" },
          {
            ...common,
            type: "buy",
            securityId,
            quantity: input.quantity,
            price: input.price,
            amount: toDecimal(input.quantity).times(input.price).toDecimalPlaces(2, Rounding.halfUp).toFixed(2),
            fees: "0",
            notes: input.notes ?? "DRP allotment",
          },
        ],
        "manual entry",
      );
      return buy!;
    }
    case "capital_return":
      row = { ...common, type: "capital_return", securityId: await resolve(input.code, undefined), amount: input.amount };
      break;
    case "rights_sale":
      row = { ...common, type: "rights_sale", securityId: await resolve(input.code, undefined), amount: input.amount };
      break;
    case "demerger":
      row = {
        ...common,
        type: "demerger",
        securityId: await resolve(input.code, undefined),
        relatedSecurityId: await resolve(input.relatedCode, input.relatedSecurityName),
        relatedQuantity: input.relatedQuantity,
        costBasePercent: input.costBasePercent,
        demergerRollover: input.noRollover === "on" ? false : null,
      };
      break;
  }
  return deps.portfolio.addTransaction(row, "manual entry");
}

export async function resolveSecurity(deps: ManualEntryDeps, userId: string, ticker: string, name: string | undefined): Promise<string> {
  const found = (await deps.securities.findActive("ASX", [ticker])).get(ticker);
  if (found) return found.id;
  if (!name) throw new ManualEntryError(`${ticker} is not in Orion yet. Add its company name so it can be created.`);
  const created = await deps.securities.ensure(
    { exchangeCode: "ASX", ticker, name, type: /\bETF\b/i.test(name) ? "etf" : "stock", currency: "AUD" },
    userId,
    "manual entry",
  );
  return created.id;
}
