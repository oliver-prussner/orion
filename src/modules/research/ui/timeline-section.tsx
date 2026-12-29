import { datesInWords, savedDay, shortDate } from "@/lib/ui/dates";
import { Folded } from "@/lib/ui/folded";
import { Empty, Section, Tag } from "@/lib/ui/kit";
import type { getDb } from "@/core/db/server";
import type { PlainDate } from "@/core/finance";
import { KNOWLEDGE_LABELS, labelCounts, sinceSummary, type TimelineItem } from "@/core/research/timeline";
import { loadCompanyTimeline } from "@/core/research/timeline-load";
import { markTimelineSeenAction } from "./timeline-actions";

type Db = ReturnType<typeof getDb>;

/** How many timeline items the page holds; older ones are counted, not shown. */
const SHOWN = 40;

/**
 * "What changed" (accumulating knowledge): one dated list of everything Orion
 * recorded about the company, each labelled fact, guidance, estimate or
 * speculation with its source, and what is new since ollie last marked it as read.
 */
export async function TimelineSection({ db, userId, securityId, today }: { db: Db; userId: string; securityId: string; today: PlainDate }) {
  const t = await loadCompanyTimeline(db, userId, securityId, today);
  const fresh = new Set(t.fresh.map((i) => i.id));
  const summary = sinceSummary(t.fresh);
  const urgent = summary.highlights.filter((i) => i.important);
  const changes = t.items.filter((i) => !i.routine);
  const shown = changes.slice(0, SHOWN);
  const paperwork = t.items.filter((i) => i.routine);
  const row = (i: TimelineItem) => <Change key={i.id} item={i} isNew={!i.routine && fresh.has(i.id)} today={today} />;

  return (
    <Section title="What changed" id="what-changed">
      {t.items.length === 0 ? (
        <Empty>Nothing recorded about this company yet.</Empty>
      ) : (
        <div className="flex flex-col gap-3">
          <div className="flex flex-col gap-2 text-sm" role="group" aria-label="Since you last looked">
            <div className="flex items-center justify-between gap-3 text-muted">
              {summary.total === 0 ? (
                <p>Nothing new{t.seenAt ? ` since ${shortDate(savedDay(t.seenAt), today)}` : " in the last week"}.</p>
              ) : (
                <p>
                  {summary.total} new: {labelCounts(summary.byLabel)}.
                </p>
              )}
              {summary.total > 0 && (
                <form action={markTimelineSeenAction} className="shrink-0">
                  <input type="hidden" name="securityId" value={securityId} />
                  <button type="submit" className="rounded border border-border px-3 py-1 text-sm text-foreground">
                    Mark as read
                  </button>
                </form>
              )}
            </div>
            {urgent.map((i) => (
              <p key={i.id}>
                <span className="font-semibold">Important:</span> {datesInWords(i.title, today)}
              </p>
            ))}
          </div>
          {shown.length > 0 && <Folded label="Timeline" shown={3} items={shown.map(row)} />}
          {changes.length > SHOWN && <p className="text-sm text-muted">{changes.length - SHOWN} older changes not shown.</p>}
          {paperwork.length > 0 && (
            <details>
              <summary className="flex min-h-11 cursor-pointer items-center px-1 text-[0.9375rem] font-semibold text-accent">
                {paperwork.length} routine notice{paperwork.length === 1 ? "" : "s"}
              </summary>
              <p className="mb-2 px-1 text-sm text-muted">Share awards, tax withholding and forms that say nothing new about the company.</p>
              <Folded label="Routine notices" shown={10} items={paperwork.slice(0, SHOWN).map(row)} />
              {paperwork.length > SHOWN && <p className="mt-2 px-1 text-sm text-muted">These are the newest {SHOWN}.</p>}
            </details>
          )}
        </div>
      )}
    </Section>
  );
}

function Change({ item: i, isNew, today }: { item: TimelineItem; isNew: boolean; today: PlainDate }) {
  return (
    <li className="flex items-start gap-3 py-3 text-[0.9375rem] leading-snug">
      <Tag tone={i.label === "fact" ? "info" : "plain"}>{KNOWLEDGE_LABELS[i.label]}</Tag>
      <div className="min-w-0 flex-1">
        <p className="font-semibold">{datesInWords(i.title, today)}</p>
        {i.detail && <p className="mt-0.5 line-clamp-2 text-[0.84375rem] text-muted">{datesInWords(i.detail, today)}</p>}
        <p className="mt-0.5 text-[0.84375rem] text-muted">
          {isNew && <span className="font-semibold text-foreground">New · </span>}
          {shortDate(i.date, today)} ·{" "}
          {i.url ? (
            <a href={i.url} className="underline" rel="noreferrer" target="_blank">
              {i.source}
            </a>
          ) : (
            i.source
          )}
        </p>
      </div>
    </li>
  );
}
