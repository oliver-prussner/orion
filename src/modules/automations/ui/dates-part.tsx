import Link from "next/link";
import type { CalendarEntry } from "@/core/catalysts/calendar";
import { whenFrom, type PlainDate } from "@/core/finance";
import { companyHref } from "@/lib/company-links";
import { shortDate } from "@/lib/ui/dates";
import { DeleteButton } from "@/lib/ui/delete-button";
import { Folded } from "@/lib/ui/folded";
import { Empty, Fold, Row, Section, Tag } from "@/lib/ui/kit";
import { deleteCatalystAction } from "./catalyst-actions";
import { NewCatalystForm } from "./catalyst-form";

/** Dates that may move a share price, soonest first: the ones Orion expects and the ones typed in, which can be deleted. */
export function DatesPart({ events, today }: { events: readonly CalendarEntry[]; today: PlainDate }) {
  return (
    <Section title="Dates in the next 12 months">
      <div className="flex flex-col gap-2.5">
        {events.length === 0 ? (
          <Empty>No dates yet. Orion fills in results days and dividends for companies you own or watch. You can add others.</Empty>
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
                    {e.securityId && (
                      <>
                        <Link href={companyHref(e.securityId)} className="text-accent">
                          {e.ticker}
                        </Link>{" "}
                      </>
                    )}
                    {e.title}
                  </>
                }
                detail={
                  <>
                    {whenFrom(today, e.eventDate)}
                    {!e.confirmed && ", expected but not confirmed"} ·{" "}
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
                  e.manual && (
                    <form action={deleteCatalystAction}>
                      <input type="hidden" name="id" value={e.id} />
                      <DeleteButton what={`${e.ticker} ${e.title}`} />
                    </form>
                  )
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
