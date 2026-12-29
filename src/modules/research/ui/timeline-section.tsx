import { fullDate } from "@/lib/ui/dates";
import type { getDb } from "@/core/db/server";
import type { PlainDate } from "@/core/finance";
import { KNOWLEDGE_LABELS, labelCounts, sinceSummary, type TimelineItem } from "@/core/research/timeline";
import { loadCompanyTimeline } from "@/core/research/timeline-load";
import { markTimelineSeenAction } from "./timeline-actions";

type Db = ReturnType<typeof getDb>;

/** How many timeline items the page lists; older ones are counted, not shown. */
const SHOWN = 40;

const LABEL_STYLE: Record<TimelineItem["label"], string> = {
  fact: "border-border",
  guidance: "border-border",
  estimate: "border-border border-dashed",
  speculation: "border-border border-dotted",
};

/**
 * "What changed" (accumulating knowledge): one dated list of everything Orion
 * recorded about the company, each labelled fact, guidance, estimate or
 * speculation with its source, and what is new since ollie last marked it as read.
 */
export async function TimelineSection({ db, userId, securityId, today }: { db: Db; userId: string; securityId: string; today: PlainDate }) {
  const t = await loadCompanyTimeline(db, userId, securityId, today);
  const fresh = new Set(t.fresh.map((i) => i.id));
  const summary = sinceSummary(t.fresh);
  const shown = t.items.slice(0, SHOWN);

  return (
    <section aria-labelledby="what-changed" className="flex flex-col gap-3">
      <h2 id="what-changed" className="text-lg font-semibold">
        What changed
      </h2>
      <p className="text-sm text-muted">
        Price moves of 10% or more in a day, announcements, filings, insider trades, scores, valuations, thesis changes, claim checks and management promises since {fullDate(t.from)}, newest first. Each is labelled
        fact, guidance, estimate or speculation, with its source.
      </p>

      <div className="card px-4 py-3 text-sm" aria-label="Since you last looked">
        <p className="font-medium">Since you last looked{t.seenAt ? ` (${fullDate(t.seenAt.toISOString().slice(0, 10))})` : ""}</p>
        {summary.total === 0 ? (
          <p className="mt-1">Nothing new.</p>
        ) : (
          <>
            <p className="mt-1">
              {summary.total} new: {labelCounts(summary.byLabel)}.{t.seenAt ? "" : " You have not marked this timeline as read yet, so everything counts as new."}
            </p>
            <ul className="mt-1 list-disc pl-5">
              {summary.highlights.map((i) => (
                <li key={i.id}>
                  {fullDate(i.date)}: {i.title}
                  {i.important ? " (needs attention)" : ""}
                </li>
              ))}
            </ul>
          </>
        )}
        {t.items.length > 0 && (
          <form action={markTimelineSeenAction} className="mt-2">
            <input type="hidden" name="securityId" value={securityId} />
            <button type="submit" className="rounded border border-border px-3 py-1 text-sm">
              Mark as read
            </button>
          </form>
        )}
      </div>

      {shown.length === 0 ? (
        <p className="text-sm text-muted">Nothing recorded about this company yet.</p>
      ) : (
        <ol className="flex flex-col gap-2" aria-label="Timeline">
          {shown.map((i) => (
            <li key={i.id} className={`rounded-lg border px-4 py-2 text-sm ${LABEL_STYLE[i.label]}`}>
              <p>
                <span className="tabular-nums">{fullDate(i.date)}</span> <span className="rounded bg-surface px-1.5 py-0.5 text-xs">{KNOWLEDGE_LABELS[i.label]}</span>
                {fresh.has(i.id) && <span className="ml-1 text-xs font-medium">New </span>} {i.title}
              </p>
              {i.detail && <p className="text-muted">{i.detail}</p>}
              <p className="text-xs text-muted">
                Source:{" "}
                {i.url ? (
                  <a href={i.url} className="underline" rel="noreferrer" target="_blank">
                    {i.source}
                  </a>
                ) : (
                  i.source
                )}
              </p>
            </li>
          ))}
        </ol>
      )}
      {t.items.length > SHOWN && <p className="text-sm text-muted">{t.items.length - SHOWN} older changes not shown.</p>}
    </section>
  );
}
