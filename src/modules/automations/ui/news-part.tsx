import Link from "next/link";
import { eventSourceName, type OrionEvent } from "@/core/db/repositories/events";
import { readableTitle } from "@/core/events/routine";
import { companyHref } from "@/lib/company-links";
import { shortDate } from "@/lib/ui/dates";
import { DeleteButton } from "@/lib/ui/delete-button";
import { Folded } from "@/lib/ui/folded";
import { Empty, Fold, Row, Section, Tag } from "@/lib/ui/kit";
import { deleteEventAction } from "./event-actions";
import { NewEventForm } from "./event-form";
import { EVENT_CATEGORY_LABELS, EVENT_KIND_LABELS } from "./event-labels";

/** Routine notices sent with the page, newest first. A busy month has over a thousand, which made the screen slow to open. */
const ROUTINE_SENT = 60;

/** News of the last 30 days (issue #199): announcements, filings and links typed in or shared. */
export function NewsPart({ items, followed, today }: { items: readonly OrionEvent[]; followed: ReadonlySet<string>; today: string }) {
  // Entries added by hand and shared links always stay in view.
  const main = items.filter((e) => e.manual || e.kind === "shared_link" || (e.materiality !== "info" && (e.securities.length === 0 || e.securities.some((s) => followed.has(s.id)))));
  const shown = new Set(main.map((e) => e.id));
  const rest = items.filter((e) => !shown.has(e.id));
  const row = (e: OrionEvent) => <NewsRow key={e.id} event={e} today={today} />;
  return (
    <Section title="News of the last 30 days">
      <div className="flex flex-col gap-2.5">
        {main.length > 0 ? (
          <Folded label="News" shown={12} items={main.map(row)} />
        ) : (
          <Empty>{rest.length > 0 ? "Only routine notices, or news about companies you do not follow." : "Nothing in the last 30 days."}</Empty>
        )}
        {rest.length > 0 && (
          <details>
            <summary className="flex min-h-11 cursor-pointer items-center px-1 text-[0.9375rem] font-semibold text-accent">{rest.length.toLocaleString("en-AU")} routine or about other companies</summary>
            <Folded label="Routine notices and other companies" shown={20} items={rest.slice(0, ROUTINE_SENT).map(row)} />
            {rest.length > ROUTINE_SENT && <p className="mt-2 px-1 text-sm text-muted">These are the newest {ROUTINE_SENT}. Each company&apos;s page has all of its own.</p>}
          </details>
        )}
        <Fold summary="Add an announcement yourself">
          <NewEventForm />
        </Fold>
      </div>
      <p className="mt-2 px-1 text-[0.84375rem] text-muted">
        US filings come from SEC each night. ASX announcements come from FinancialFilings and your CommSec alert emails. Changes in ASX short positions come from ASIC about three business days late (© Australian Securities &amp; Investments Commission).
      </p>
    </Section>
  );
}

function NewsRow({ event: e, today }: { event: OrionEvent; today: string }) {
  const title = readableTitle(e);
  return (
    <Row
      tag={e.materiality === "material" ? <Tag tone="info">Big</Tag> : undefined}
      title={
        e.url ? (
          <a href={e.url} target="_blank" rel="noreferrer" className="hover:underline">
            {title}
            <span aria-hidden className="text-muted"> ↗</span>
            <span className="sr-only"> (opens another site)</span>
          </a>
        ) : (
          title
        )
      }
      detail={
        <>
          {e.securities.map((s) => (
            <span key={s.id}>
              <Link href={companyHref(s.id)} className="tap font-semibold text-accent">
                {s.ticker}
              </Link>
              {" · "}
            </span>
          ))}
          {shortDate(e.occurredOn, today)} · {EVENT_KIND_LABELS[e.kind]}
          {e.category !== "other" && `, ${EVENT_CATEGORY_LABELS[e.category].toLowerCase()}`} · {e.manual ? `Typed in: ${e.sourceDescription}` : eventSourceName(e.source, e.details)}
        </>
      }
      right={
        e.manual && (
          <form action={deleteEventAction}>
            <input type="hidden" name="id" value={e.id} />
            <DeleteButton what={`${e.securities.map((s) => s.ticker).join(" ")} ${readableTitle(e)}`} />
          </form>
        )
      }
    />
  );
}
