"use client";

import { useActionState, useState } from "react";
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
  ["split", "Share split or consolidation"],
  ["takeover", "Takeover paid in shares"],
] as const;
type Kind = (typeof TYPES)[number][0];

const input = "rounded border border-border bg-transparent px-2 py-1.5";

function Field({ label, name, hint, ...props }: { label: string; name: string; hint?: string } & React.InputHTMLAttributes<HTMLInputElement>) {
  return (
    <label className="flex flex-col gap-1 text-sm">
      {label}
      <input name={name} className={input} {...props} />
      {hint && <span className="text-xs text-muted">{hint}</span>}
    </label>
  );
}

const number = { inputMode: "decimal" as const, pattern: String.raw`\d+(\.\d+)?`, autoComplete: "off" };

export function TransactionForm({ accountId }: { accountId: string }) {
  const [state, action, pending] = useActionState(addTransactionAction, INITIAL);
  const [kind, setKind] = useState<Kind>("dividend");

  return (
    <form action={action} className="flex flex-col gap-3">
      <input type="hidden" name="accountId" value={accountId} />
      <div className="flex flex-wrap items-end gap-3">
        <label className="flex flex-col gap-1 text-sm">
          Type
          <select name="type" value={kind} onChange={(e) => setKind(e.target.value as Kind)} className={input}>
            {TYPES.map(([value, label]) => (
              <option key={value} value={value}>
                {label}
              </option>
            ))}
          </select>
        </label>
        <Field label={kind === "split" ? "Effective date" : kind === "takeover" ? "Implementation date" : "Date"} name="tradeDate" type="date" required />

        {(kind === "buy" || kind === "sell") && (
          <>
            <Field label="ASX code" name="code" required maxLength={6} />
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
            <Field label="ASX code" name="code" required maxLength={6} />
            <Field label="Cash received" name="amount" required {...number} />
            <Field label="Franked %" name="frankingPercent" {...number} />
            <Field label="Franking credit" name="frankingCredit" {...number} hint="As shown on the dividend statement" />
            <Field label="Withholding tax" name="withholdingTax" {...number} />
            <Field label="Company name" name="securityName" hint="Only if Orion does not know the code yet" />
          </>
        )}
        {kind === "split" && (
          <>
            <Field label="ASX code" name="code" required maxLength={6} />
            <Field label="Every … old shares" name="splitFrom" required {...number} />
            <Field label="become … new shares" name="splitTo" required {...number} />
          </>
        )}
        {kind === "takeover" && (
          <>
            <Field label="Code given up" name="code" required maxLength={6} />
            <Field label="Units given up" name="quantity" required {...number} />
            <Field label="Code received" name="relatedCode" required maxLength={6} />
            <Field label="Units received" name="relatedQuantity" required {...number} />
            <Field label="Company name received" name="relatedSecurityName" hint="Only if Orion does not know the code yet" />
          </>
        )}
        <Field label="Notes" name="notes" maxLength={500} />
        <button type="submit" disabled={pending} className="rounded border border-border px-3 py-1.5 text-sm disabled:opacity-60">
          {pending ? "Saving…" : "Add transaction"}
        </button>
      </div>
      {kind === "takeover" && (
        <p className="text-xs text-muted">The cost base and purchase dates of the shares given up carry over to the shares received (scrip-for-scrip rollover). Takeovers with a cash part are not supported yet.</p>
      )}
      {state.message && (
        <p role="status" className={state.status === "error" ? "text-sm text-red-600" : "text-sm"}>
          {state.message}
        </p>
      )}
    </form>
  );
}
