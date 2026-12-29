import { fullDate } from "@/lib/ui/dates";
import { inboxRepository } from "@/core/db/repositories/inbox";
import type { AccountRow } from "@/core/db/repositories/portfolio";
import type { getDb } from "@/core/db/server";
import { parseCommsecTradeConfirmationPdf, toTradeTransactionDraft } from "../import/commsec-trade-confirmation";
import type { TradeTransactionDraft } from "../import/trade-draft";
import { InboxNoteForm } from "./inbox-note-form";

type Db = ReturnType<typeof getDb>;

/** Contract notes the Gmail script delivered, waiting for ollie (issue #30). Hidden when there are none. */
export async function InboxSection({ db, userId, accounts }: { db: Db; userId: string; accounts: AccountRow[] }) {
  const inbox = inboxRepository(db, userId);
  const waiting = await inbox.waiting();
  if (waiting.length === 0) return null;
  const aud = accounts.filter((a) => a.baseCurrency === "AUD").map((a) => ({ id: a.id, name: a.name }));

  const rows = await Promise.all(
    waiting.map(async (doc) => {
      if (doc.status !== "pending") return { doc, draft: null as TradeTransactionDraft | null };
      const file = await inbox.file(doc.id);
      // Read when stored; read again here to show what will be imported.
      try {
        return { doc, draft: file ? toTradeTransactionDraft(await parseCommsecTradeConfirmationPdf(file.content)) : null };
      } catch {
        return { doc, draft: null };
      }
    }),
  );

  return (
    <section aria-labelledby="inbox-heading" className="card p-4">
      <h2 id="inbox-heading" className="text-lg font-semibold">
        Contract notes from Gmail
      </h2>
      <p className="mt-1 text-sm text-muted">Waiting for you. Importing adds the trade to the account; a trade already there is not added twice.</p>
      <ul className="mt-3 flex flex-col gap-4">
        {rows.map(({ doc, draft }) => {
          const label = draft ? `${draft.type === "buy" ? "Bought" : "Sold"} ${draft.quantity} ${draft.code}` : (doc.emailSubject ?? doc.fileName);
          return (
            <li key={doc.id} className="flex flex-col gap-1">
              <p className="text-sm">
                <span className="font-medium">{label}</span>
                {draft && (
                  <span className="text-muted">
                    {" "}
                    at {draft.price} on {fullDate(draft.tradeDate)}, brokerage {draft.fees}, confirmation {draft.externalReference}
                  </span>
                )}
              </p>
              {doc.status === "unreadable" && (
                <p className="text-sm text-negative">
                  Orion could not read this note ({doc.problem}). CommSec may have changed the format; add the trade by hand and dismiss this.
                </p>
              )}
              <InboxNoteForm documentId={doc.id} label={label} accounts={aud} readable={doc.status === "pending"} />
            </li>
          );
        })}
      </ul>
    </section>
  );
}
