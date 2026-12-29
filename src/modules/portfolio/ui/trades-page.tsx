import Link from "next/link";
import { connection } from "next/server";
import { Suspense } from "react";
import { requireUserDb } from "@/core/auth/require-user-db";
import { portfolioRepository, type AccountRow, type TransactionRow } from "@/core/db/repositories/portfolio";
import { securityMasterRepository, type SecurityRow } from "@/core/db/repositories/securities";
import { databaseConfigured } from "@/core/db/server";
import { exactPriceText, LedgerError, priceText, toDecimal } from "@/core/finance";
import { RECORDED_DIVIDEND_PREFIX, type PortfolioDatabase } from "@/core/portfolio";
import { fullDate } from "@/lib/ui/dates";
import { DeleteButton } from "@/lib/ui/delete-button";
import { Empty, Fold, Halves, PageTitle, Section, Topic, Topics } from "@/lib/ui/kit";
import { LoadingScreen } from "@/lib/ui/loading-screen";
import { stateOf, type AccountState } from "../services/account-state";
import { AccountForm } from "./account-form";
import { deleteTransactionAction } from "./actions";
import { grouped, Notice } from "./exposure-table";
import { HoldingsCheckForm } from "./holdings-check-form";
import { ImportForm } from "./import-form";
import { InboxSection } from "./inbox-section";
import { TransactionForm } from "./transaction-form";

/** Everything that puts trades into Orion, and the trades themselves. The Portfolio screen only reads. */
export function TradesPage() {
  return (
    <section className="page">
      <PageTitle title="Trades" back={{ href: "/portfolio", label: "Portfolio" }}>
        Add trades from CommSec or by hand. Orion works out what you own from these.
      </PageTitle>
      <Suspense fallback={<LoadingScreen parts={["heading", "form", "heading", "form"]} />}>
        <Content />
      </Suspense>
    </section>
  );
}

async function Content() {
  await connection();
  if (!databaseConfigured()) return <Notice>The database is not connected in this environment, so there is nothing to show yet.</Notice>;
  const ctx = await requireUserDb();
  if (!ctx.ok) return <Notice>{ctx.message}</Notice>;
  const { db, user } = ctx;
  const accounts = await portfolioRepository(db, user.id).listAccounts();
  return (
    <div className="mt-6 flex flex-col gap-10">
      <InboxSection db={db} userId={user.id} accounts={accounts} />
      {accounts.length === 0 && <Empty>Start by adding your account below. Then import its trades from CommSec.</Empty>}
      {accounts.map((account) => (
        <AccountTrades key={account.id} account={account} db={db} userId={user.id} />
      ))}
      {accounts.length === 0 ? (
        <Section title="Add your account">
          <div className="card p-4">
            <AccountForm />
          </div>
        </Section>
      ) : (
        <Fold summary="Add another account">
          <AccountForm />
        </Fold>
      )}
    </div>
  );
}

async function AccountTrades({ account, db, userId }: { account: AccountRow; db: PortfolioDatabase; userId: string }) {
  const repo = portfolioRepository(db, userId);
  const transactions = await repo.listTransactions(account.id);
  const ids = [...new Set(transactions.flatMap((t) => [t.securityId, t.relatedSecurityId]).filter((id): id is string => id !== null))];
  const securities = await securityMasterRepository(db).findByIds(ids);

  let state: AccountState | null = null;
  let problem: string | null = null;
  try {
    state = stateOf(account.baseCurrency, transactions);
  } catch (error) {
    if (!(error instanceof LedgerError)) throw error;
    const t = transactions.find((row) => row.id === error.eventId);
    const what = t ? `the ${t.type} of ${t.quantity ?? ""} ${t.securityId ? (securities.get(t.securityId)?.ticker ?? "") : ""} on ${fullDate(t.tradeDate)}`.replace(/\s+/g, " ") : "a transaction";
    problem = `${what}: ${error.message.replace(/^Transaction \S+: /, "")}. If the units came from a takeover, transfer or a trade before your first statement, enter that first.`;
  }

  return (
    <article aria-labelledby={`account-${account.id}`} className="flex flex-col gap-7">
      <h2 id={`account-${account.id}`} className="text-xl font-semibold">
        {account.name} <span className="text-sm font-normal text-muted">{account.broker} · {account.baseCurrency}</span>
      </h2>
      {problem && (
        <p role="alert" className="card border-negative p-4 text-[0.9375rem] text-negative">
          Holdings cannot be worked out until this is fixed: {problem}
        </p>
      )}
      <Halves flush>
        <>
          <div>
          <h3 className="mb-2.5 text-lg font-semibold">Add or check trades</h3>
          <Topics>
            <Topic id={`import-${account.id}`} title="Import from CommSec" answer="A statement, contract note or trades file">
              <ImportForm accountId={account.id} />
            </Topic>
            <Topic id={`by-hand-${account.id}`} title="Add one by hand" answer="A trade, dividend, split or takeover">
              <TransactionForm accountId={account.id} />
            </Topic>
            <Topic id={`check-${account.id}`} title="Check against CommSec" answer="Compare units with your CommSec holdings file">
              <HoldingsCheckForm accountId={account.id} />
            </Topic>
          </Topics>
          </div>
          {state && (
            <div>
              <h3 className="mb-2.5 text-lg font-semibold">What these add up to</h3>
              <div className="card p-4">
                <HoldingsTable state={state} securities={securities} currency={account.baseCurrency} />
              </div>
            </div>
          )}
        </>
        {transactions.length > 0 && <TradeList transactions={transactions} securities={securities} />}
      </Halves>
    </article>
  );
}

function HoldingsTable({ state, securities, currency }: { state: AccountState; securities: Map<string, SecurityRow>; currency: string }) {
  if (state.holdings.length === 0) return <p className="text-[0.9375rem] text-muted">No shares held.</p>;
  const cell = "py-1.5 pl-3 text-right tabular-nums";
  return (
    <div className="overflow-x-auto">
      <table className="w-full text-left text-sm">
        <caption className="sr-only">Holdings</caption>
        <thead className="text-muted">
          <tr>
            <th className="py-1.5 font-normal">Code</th>
            <th className="py-1.5 pl-3 text-right font-normal">Units</th>
            <th className="py-1.5 pl-3 text-right font-normal">Average cost</th>
            <th className="py-1.5 pl-3 text-right font-normal">Cost ({currency})</th>
          </tr>
        </thead>
        <tbody>
          {state.holdings.map((h) => (
            <tr key={h.securityId} className="border-t border-border">
              <td>
                <Link className="flex min-h-11 items-center font-medium text-accent" href={`/research/security/${h.securityId}`}>
                  {securities.get(h.securityId)?.ticker ?? "?"}
                </Link>
              </td>
              <td className={cell}>{grouped(h.quantity, h.quantity.isInteger() ? 0 : 4)}</td>
              <td className={cell}>{exactPriceText(h.costBase.dividedBy(h.quantity), currency)}</td>
              <td className={cell}>{grouped(h.costBase, 2)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

const WORDS: Partial<Record<TransactionRow["type"], string>> = { buy: "Bought", sell: "Sold", dividend: "Dividend from", takeover: "Takeover of", demerger: "Demerger from", split: "Split of", capital_return: "Capital return from", rights_sale: "Rights sold on" };

function tradeTitle(t: TransactionRow, ticker: (id: string) => string): string {
  const word = WORDS[t.type] ?? t.type.charAt(0).toUpperCase() + t.type.slice(1).replace("_", " ");
  return [word, (t.type === "buy" || t.type === "sell") && t.quantity ? grouped(toDecimal(t.quantity), toDecimal(t.quantity).isInteger() ? 0 : 4) : "", t.securityId ? ticker(t.securityId) : ""].filter(Boolean).join(" ");
}

/** Shown before the rest fold away. */
const TRADES_SHOWN = 8;

function TradeList({ transactions, securities }: { transactions: TransactionRow[]; securities: Map<string, SecurityRow> }) {
  const ticker = (id: string) => securities.get(id)?.ticker ?? "?";
  const row = (t: TransactionRow) => {
    const detail = [
      fullDate(t.tradeDate),
      t.price && `at ${exactPriceText(toDecimal(t.price), t.currency)}`,
      (t.type === "takeover" || t.type === "demerger") && t.relatedSecurityId && `${t.quantity ? `${t.quantity} ` : ""}→ ${t.relatedQuantity} ${ticker(t.relatedSecurityId)}`,
      t.type === "split" && `${t.splitFrom} → ${t.splitTo}`,
      t.type === "demerger" && t.costBasePercent && `${t.costBasePercent}% of cost`,
      !toDecimal(t.fees).isZero() && `fees ${priceText(toDecimal(t.fees), t.currency)}`,
      t.externalReference && !t.externalReference.startsWith(RECORDED_DIVIDEND_PREFIX) && `no. ${t.externalReference.replace(/^manual:/, "")}`,
    ].filter(Boolean);
    return (
      <li key={t.id} className="flex min-h-11 items-start gap-3 py-3 text-[0.9375rem] leading-snug">
        <span className="min-w-0 flex-1">
          <span className="block font-semibold">{tradeTitle(t, ticker)}</span>
          <span className="mt-0.5 block text-[0.84375rem] break-words text-muted">{detail.join(" · ")}</span>
        </span>
        <span className="flex shrink-0 flex-col items-end tabular-nums">
          {t.amount && <span>{priceText(toDecimal(t.amount), t.currency)}</span>}
          <form action={deleteTransactionAction}>
            <input type="hidden" name="id" value={t.id} />
            <DeleteButton what={`${t.type} on ${fullDate(t.tradeDate)}`} />
          </form>
        </span>
      </li>
    );
  };
  const newest = [...transactions].reverse();
  const rest = newest.length - TRADES_SHOWN;
  return (
    <div>
      <h3 className="mb-2.5 text-lg font-semibold">All trades ({transactions.length})</h3>
      <ul aria-label="Trades, newest first" className="card divide-y divide-border px-4">
        {newest.slice(0, TRADES_SHOWN).map(row)}
      </ul>
      {rest > 0 && (
        <details className="mt-2">
          <summary className="flex min-h-11 cursor-pointer items-center px-1 text-[0.9375rem] font-semibold text-accent">Show {rest} more</summary>
          <ul aria-label="Older trades" className="card divide-y divide-border px-4">
            {newest.slice(TRADES_SHOWN).map(row)}
          </ul>
        </details>
      )}
    </div>
  );
}
