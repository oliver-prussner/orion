import Link from "next/link";
import { ALERT_LEVEL_LABELS, automationsToday } from "@/core/automations";
import type { AlertRow } from "@/core/db/repositories/automations";
import { companyHref } from "@/lib/company-links";
import { datesInWords, shortDate } from "@/lib/ui/dates";
import { Approval } from "@/lib/ui/approval";
import { Turning } from "@/lib/ui/disclosure";
import { Empty, Section } from "@/lib/ui/kit";
import { sydneyTime } from "../services/describe";
import { alertDoneAction, alertNotDoneAction, dismissAlertAction, markAllReadAction, rateAlertAction } from "./actions";

const LEVEL_ORDER: Record<AlertRow["level"], number> = { act_now: 0, review_today: 1, for_record: 2 };
/** Read alerts shown before the rest fold away. */
const READ_SHOWN = 5;

/** What Orion found: unread alerts first, the urgent ones at the top (D-041), then the ones already read. */
export function AlertsPart({ alerts, tickers }: { alerts: readonly AlertRow[]; tickers: ReadonlyMap<string, string> }) {
  const unread = alerts.filter((a) => !a.readAt).sort((a, b) => LEVEL_ORDER[a.level] - LEVEL_ORDER[b.level]);
  const read = alerts.filter((a) => a.readAt);
  const row = (a: AlertRow) => <AlertCard key={a.id} alert={a} ticker={a.securityId ? tickers.get(a.securityId) : undefined} />;
  return (
    <div className="flex flex-col gap-7">
      <Section
        title={unread.length === 0 ? "New" : `New (${unread.length})`}
        action={
          unread.length > 1 && (
            <form action={markAllReadAction}>
              <button type="submit" className="-my-3 min-h-11 font-semibold text-accent">
                Mark all done
              </button>
            </form>
          )
        }
      >
        {unread.length === 0 ? (
          <Empty>You&apos;re all caught up. Orion checks every day and puts anything it finds here.</Empty>
        ) : (
          <ul className="flex flex-col gap-2.5" aria-label="New alerts">
            {unread.map(row)}
          </ul>
        )}
      </Section>
      {read.length > 0 && (
        <Section title="Done">
          <ul className="flex flex-col gap-2.5" aria-label="Done alerts">
            {read.slice(0, READ_SHOWN).map(row)}
          </ul>
          {read.length > READ_SHOWN && (
            <details className="mt-2">
              <summary className="flex min-h-11 cursor-pointer items-center px-1 text-[0.9375rem] font-semibold text-accent">Show {read.length - READ_SHOWN} more</summary>
              <ul className="flex flex-col gap-2.5" aria-label="Done alerts, continued">
                {read.slice(READ_SHOWN).map(row)}
              </ul>
            </details>
          )}
        </Section>
      )}
    </div>
  );
}

const quiet = "min-h-11 rounded border border-border px-3.5 text-sm font-semibold";

function AlertCard({ alert: a, ticker }: { alert: AlertRow; ticker?: string }) {
  const open = a.securityId && (
    <Link href={companyHref(a.securityId)} className="inline-flex min-h-11 items-center px-1 font-semibold text-accent">
      Open {ticker ?? "the company"}
    </Link>
  );
  if (!a.readAt) {
    return (
      <li>
        <Approval
          tag={ALERT_LEVEL_LABELS[a.level]}
          title={a.title}
          label="Done"
          doneLabel="Done"
          doneText={a.title}
          action={alertDoneAction}
          undo={alertNotDoneAction}
          fields={{ id: a.id }}
          other={open}
        >
          <p>{datesInWords(a.reason, automationsToday())}</p>
          <p className="text-sm text-muted">{sydneyTime(a.createdAt)}</p>
          <More alert={a} ticker={ticker} />
        </Approval>
      </li>
    );
  }
  return (
    <li className="card px-4 pt-4 pb-1 text-[0.9375rem]">
      <h3 className="font-semibold text-muted">{a.title}</h3>
      <p className="mt-1 text-muted">{datesInWords(a.reason, automationsToday())}</p>
      <p className="mt-1 text-sm text-muted">{sydneyTime(a.createdAt)}</p>
      <More alert={a} ticker={ticker} />
      {open}
    </li>
  );
}

function More({ alert: a, ticker }: { alert: AlertRow; ticker?: string }) {
  return (
    <details className="group w-full">
      <summary className="flex min-h-11 cursor-pointer items-center gap-1.5 text-sm text-muted">
        <Turning /> Why Orion says this, and was it useful?
      </summary>
      <div className="flex flex-col gap-3 pb-1">
        <Evidence evidence={a.evidence} ticker={ticker} />
        <div className="flex flex-wrap gap-2">
          <RateAlert id={a.id} rating={a.rating} />
          <form action={dismissAlertAction}>
            <input type="hidden" name="id" value={a.id} />
            <button type="submit" className={quiet}>
              Remove
            </button>
          </form>
        </div>
      </div>
    </details>
  );
}

const RATINGS = [
  { value: "worth_reading", label: "Useful" },
  { value: "not_useful", label: "Not useful" },
] as const;

function RateAlert({ id, rating }: { id: string; rating: AlertRow["rating"] }) {
  return (
    <div className="flex gap-2" role="group" aria-label="Rate this alert">
      {RATINGS.map((r) => (
        <form key={r.value} action={rateAlertAction}>
          <input type="hidden" name="id" value={id} />
          <input type="hidden" name="rating" value={r.value} />
          <button type="submit" aria-pressed={rating === r.value} className={`${quiet} aria-pressed:border-foreground aria-pressed:bg-surface`}>
            {rating === r.value && <span aria-hidden>✓ </span>}
            {r.label}
          </button>
        </form>
      ))}
    </div>
  );
}

type PriceEvidence = { ticker?: string | null; date: string; close: string; currency: string; provider: string };
type SourceEvidence = { source: string; url: string | null };

function Evidence({ evidence, ticker }: { evidence: unknown; ticker?: string }) {
  const rows = (Array.isArray(evidence) ? evidence : []) as (PriceEvidence | SourceEvidence)[];
  if (rows.length === 0) return <p className="text-sm text-muted">No source was stored with this alert.</p>;
  return (
    <ul className="flex flex-col gap-1.5 text-sm text-muted" aria-label="Evidence">
      {rows.map((r, i) =>
        "source" in r ? (
          <li key={i}>
            Source:{" "}
            {r.url ? (
              <a href={r.url} target="_blank" rel="noreferrer" className="underline">
                {r.source}
              </a>
            ) : (
              r.source
            )}
          </li>
        ) : (
          <li key={i}>
            {r.ticker ?? ticker ?? "Security"} closed at {r.currency} {r.close} on {shortDate(r.date, automationsToday())} (stored price from {r.provider})
          </li>
        ),
      )}
    </ul>
  );
}
