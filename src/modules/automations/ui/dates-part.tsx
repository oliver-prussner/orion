import Link from "next/link";
import type { CatalystEvent } from "@/core/db/repositories/catalysts";
import { whenFrom, type PlainDate } from "@/core/finance";
import { companyHref } from "@/lib/company-links";
import { shortDate } from "@/lib/ui/dates";
import { Folded } from "@/lib/ui/folded";
import { Empty, Fold, Row, Section, Tag } from "@/lib/ui/kit";
import { deleteCatalystAction } from "./catalyst-actions";
import { NewCatalystForm } from "./catalyst-form";
import { CATALYST_KIND_LABELS } from "./catalyst-labels";

/** Dates that may move a share price, soonest first. */
export function DatesPart({ events, today }: { events: readonly CatalystEvent[]; today: PlainDate }) {
  return (
    <Section title="Dates in the next 12 months">
      <div className="flex flex-col gap-2.5">
        {events.length === 0 ? (
          <Empty>No dates yet. Add results days, meetings or dividend dates you want to be ready for.</Empty>
        ) : (
          <Folded
            label="Dates"
            shown={12}
            items={events.map((e) => (
              <Row
                key={e.id}
                tag={<Tag>{shortDate(e.eventDate, today)}</Tag>}
                title={
                  <>
                    <Link href={companyHref(e.securityId)} className="text-accent">
                      {e.ticker}
                    </Link>{" "}
                    {e.title}
                  </>
                }
                detail={
                  <>
                    {whenFrom(today, e.eventDate)}
                    {!e.confirmed && ", expected but not confirmed"} · {CATALYST_KIND_LABELS[e.kind]} ·{" "}
                    {e.sourceUrl ? (
                      <a href={e.sourceUrl} target="_blank" rel="noreferrer" className="underline">
                        {e.sourceDescription}
                      </a>
                    ) : (
                      e.sourceDescription
                    )}
                  </>
                }
                right={
                  <form action={deleteCatalystAction}>
                    <input type="hidden" name="id" value={e.id} />
                    <button type="submit" className="inline-flex min-h-11 items-center text-sm font-semibold text-negative" aria-label={`Delete ${e.ticker} ${e.title}`}>
                      Delete
                    </button>
                  </form>
                }
              />
            ))}
          />
        )}
        <Fold summary="Add a date">
          <NewCatalystForm />
        </Fold>
      </div>
      <p className="mt-2 px-1 text-[0.84375rem] text-muted">To be reminded, watch for &ldquo;Upcoming dates&rdquo; under Watching.</p>
    </Section>
  );
}
