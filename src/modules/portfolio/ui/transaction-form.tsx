"use client";

import { codeKeys } from "@/lib/ui/code-keys";
import { useState } from "react";
import { useKeptForm } from "@/lib/ui/kept-form";
import { addTransactionAction, type FormState } from "./actions";

const INITIAL: FormState = { status: "idle", message: "" };

const TYPES = [
  ["buy", "Buy"],
  ["sell", "Sell"],
  ["dividend", "Dividend"],
  ["deposit", "Deposit"],
  ["withdrawal", "Withdrawal"],
  ["interest", "Interest"],
  ["fee", "Fee"],
  ["drp", "Dividend reinvested (DRP)"],
  ["split", "Share split or consolidation"],
  ["bonus", "Bonus issue"],
  ["takeover", "Takeover paid in shares"],
  ["capital_return", "Capital return"],
  ["demerger", "Demerger"],
  ["rights_sale", "Rights sold or lapsed for cash"],
] as const;
type Kind = (typeof TYPES)[number][0];

const input = "w-full min-w-0 rounded border border-border bg-transparent px-2 py-1.5";

function Field({ label, name, hint, ...props }: { label: string; name: string; hint?: string } & React.InputHTMLAttributes<HTMLInputElement>) {
  return (
    <label className="flex min-w-0 flex-col gap-1 text-sm">
      {label}
      <input name={name} className={input} {...props} />
      {hint && <span className="text-xs text-muted">{hint}</span>}
    </label>
  );
}

const number = { inputMode: "decimal" as const, pattern: String.raw`\d+(\.\d+)?`, autoComplete: "off" };

export function TransactionForm({ accountId }: { accountId: string }) {
  const { state, pending, form } = useKeptForm(addTransactionAction, INITIAL);
  const [kind, setKind] = useState<Kind>("buy");

  return (
    <form {...form} onReset={() => setKind("buy")} className="flex flex-col gap-3">
      <input type="hidden" name="accountId" value={accountId} />
      <div className="grid grid-cols-2 items-start gap-x-3 gap-y-4 lg:grid-cols-4">
        <label className="flex min-w-0 flex-col gap-1 text-sm">
          Type
          <select name="type" value={kind} onChange={(e) => setKind(e.target.value as Kind)} className={input}>
            {TYPES.map(([value, label]) => (
              <option key={value} value={value}>
                {label}
              </option>
            ))}
          </select>
        </label>
        <Field label={kind === "split" ? "Effective date" : kind === "takeover" || kind === "demerger" ? "Implementation date" : kind === "capital_return" ? "Payment date" : kind === "rights_sale" ? "Sale or payment date" : "Date"} name="tradeDate" type="date" required />

        {(kind === "buy" || kind === "sell") && (
          <>
            <Field label="ASX code" name="code" {...codeKeys} required maxLength={6} />
            <Field label="Units" name="quantity" required {...number} />
            <Field label="Price per unit" name="price" required {...number} />
            <Field label="Brokerage incl GST" name="fees" {...number} />
            <Field label="Settlement date" name="settlementDate" type="date" />
            <Field label="Contract note no." name="reference" maxLength={40} hint="Optional; stops it being entered twice" />
            <Field label="Company name" name="securityName" hint="Only if Orion does not know the code yet" />
          </>
        )}
        {(kind === "deposit" || kind === "withdrawal" || kind === "interest" || kind === "fee") && <Field label="Amount" name="amount" required {...number} />}
        {kind === "dividend" && (
          <>
            <Field label="ASX code" name="code" {...codeKeys} required maxLength={6} />
            <Field label="Cash received" name="amount" required {...number} />
            <Field label="Franked %" name="frankingPercent" {...number} />
            <Field label="Franking credit" name="frankingCredit" {...number} hint="As shown on the dividend statement" />
            <Field label="Withholding tax" name="withholdingTax" {...number} />
            <Field label="Ex-dividend date" name="exDate" type="date" hint="Optional; makes returns line up with the price drop" />
            <Field label="Company name" name="securityName" hint="Only if Orion does not know the code yet" />
          </>
        )}
        {kind === "split" && (
          <>
            <Field label="ASX code" name="code" {...codeKeys} required maxLength={6} />
            <Field label="Every … old shares" name="splitFrom" required {...number} />
            <Field label="become … new shares" name="splitTo" required {...number} />
          </>
        )}
        {kind === "takeover" && (
          <>
            <Field label="Code given up" name="code" {...codeKeys} required maxLength={6} />
            <Field label="Units given up" name="quantity" required {...number} />
            <Field label="Code received" name="relatedCode" {...codeKeys} required maxLength={6} />
            <Field label="Units received" name="relatedQuantity" required {...number} />
            <Field label="Cash received" name="cash" {...number} hint="Only for part-cash offers" />
            <Field label="Value per share received" name="valuePerShare" {...number} hint="Closing price on the implementation date. Needed with cash; without it every parcel rolls over" />
            <Field label="Company name received" name="relatedSecurityName" hint="Only if Orion does not know the code yet" />
          </>
        )}
        {kind === "drp" && (
          <>
            <Field label="ASX code" name="code" {...codeKeys} required maxLength={6} />
            <Field label="Dividend" name="amount" required {...number} hint="Total dividend reinvested" />
            <Field label="Franked %" name="frankingPercent" {...number} />
            <Field label="Franking credit" name="frankingCredit" {...number} />
            <Field label="Units allotted" name="quantity" required {...number} />
            <Field label="DRP price" name="price" required {...number} />
          </>
        )}
        {kind === "bonus" && (
          <>
            <Field label="ASX code" name="code" {...codeKeys} required maxLength={6} />
            <Field label="For every … shares held" name="bonusHeld" required {...number} />
            <Field label="… bonus shares received" name="bonusReceived" required {...number} />
          </>
        )}
        {kind === "capital_return" && (
          <>
            <Field label="ASX code" name="code" {...codeKeys} required maxLength={6} />
            <Field label="Amount returned" name="amount" required {...number} hint="Total for the whole holding" />
          </>
        )}
        {kind === "rights_sale" && (
          <>
            <Field label="ASX code" name="code" {...codeKeys} required maxLength={6} hint="The shares the rights were issued on" />
            <Field label="Amount received" name="amount" required {...number} hint="After brokerage" />
          </>
        )}
        {kind === "demerger" && (
          <>
            <Field label="Code held" name="code" {...codeKeys} required maxLength={6} />
            <Field label="Code received" name="relatedCode" {...codeKeys} required maxLength={6} />
            <Field label="Units received" name="relatedQuantity" required {...number} />
            <Field label="Cost base moved %" name="costBasePercent" required {...number} hint="From the company's or ATO's demerger notice" />
            <label className="flex items-center gap-2 text-sm">
              <input type="checkbox" name="noRollover" />
              Demerger roll-over not chosen
            </label>
            <Field label="Company name received" name="relatedSecurityName" hint="Only if Orion does not know the code yet" />
          </>
        )}
        <Field label="Notes" name="notes" maxLength={500} />
        <button type="submit" disabled={pending} className="col-span-full rounded border border-border px-4 py-1.5 text-sm sm:justify-self-start disabled:opacity-60">
          {pending ? "Saving…" : "Add transaction"}
        </button>
      </div>
      {kind === "takeover" && (
        <p className="text-xs text-muted">The cost base and purchase dates of the shares given up carry over to the shares received (scrip-for-scrip roll-over); if you give up only some units, the oldest go first. With cash, the cost base is split by value: the cash part counts as a sale, the rest rolls over. Roll-over is tested parcel by parcel: a parcel worth less than it cost counts as sold at a loss, and its new shares start at the value received. An offer paid only in cash is entered as a sell.</p>
      )}
      {kind === "drp" && (
        <p className="text-xs text-muted">Saved as the dividend plus a purchase of the allotted units at the DRP price, so the new units get their own cost and date. Any cash left over stays as cash. Exercised rights are entered as a buy at the offer price.</p>
      )}
      {kind === "bonus" && <p className="text-xs text-muted">Bonus shares cost nothing: your cost base is spread over more shares, and they keep the original purchase dates.</p>}
      {kind === "capital_return" && (
        <p className="text-xs text-muted">The return lowers the cost base of each parcel by its share. Any amount above a parcel&apos;s cost base counts as a capital gain on the payment date.</p>
      )}
      {kind === "rights_sale" && (
        <p className="text-xs text-muted">Rights cost nothing, so the whole amount is a capital gain, shared over your parcels and dated from when you bought them. Rights you took up are entered as a buy at the offer price.</p>
      )}
      {kind === "demerger" && (
        <p className="text-xs text-muted">You keep the shares you hold. The new shares take the stated % of their cost base and keep the original purchase dates (demerger roll-over). Without roll-over they count as bought on the implementation date.</p>
      )}
      {state.message && (
        <p role="status" className={state.status === "error" ? "text-sm text-negative" : "text-sm"}>
          {state.message}
        </p>
      )}
    </form>
  );
}
