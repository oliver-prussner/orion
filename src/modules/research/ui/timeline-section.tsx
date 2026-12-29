import { savedDay, shortDate } from "@/lib/ui/dates";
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
  const shown = t.items.slice(0, SHOWN);

  return (
    <Section title="What changed" id="what-changed">
      {shown.length === 0 ? (
        <Empty>Nothing recorded about this company yet.</Empty>
      ) : (
        <div className="flex flex-col gap-3">
          <div className="flex items-center justify-between gap-3 text-sm" role="group" aria-label="Since you last looked">
            <div className="min-w-0 text-muted">
              {summary.total === 0 ? (
                <p>Nothing new{t.seenAt ? ` since ${shortDate(savedDay(t.seenAt), today)}` : ""}.</p>
              ) : (
                <p>
                  {summary.total} new: {labelCounts(summary.byLabel)}.
                </p>
              )}
              {urgent.map((i) => (
                <p key={i.id} className="text-attention-ink">
                  Needs attention: {i.title}
                </p>
              ))}
            </div>
            {summary.total > 0 && (
              <form action={markTimelineSeenAction} className="shrink-0">
                <input type="hidden" name="securityId" value={securityId} />
                <button type="submit" className="rounded border border-border px-3 py-1 text-sm">
                  Mark as read
                </button>
              </form>
            )}
          </div>
          <Folded label="Timeline" shown={3} items={shown.map((i) => <Change key={i.id} item={i} isNew={fresh.has(i.id)} today={today} />)} />
          {t.items.length > SHOWN && <p className="text-sm text-muted">{t.items.length - SHOWN} older changes not shown.</p>}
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
        <p className="font-semibold">{i.title}</p>
        {i.detail && <p className="mt-0.5 line-clamp-2 text-[0.84375rem] text-muted">{i.detail}</p>}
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
