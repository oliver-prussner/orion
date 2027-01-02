import { firstDateIs, readableSignal } from "@/core/research/signal-text";
import { datesInWords, fullDate, savedDay } from "@/lib/ui/dates";
import { Fold, Topic } from "@/lib/ui/kit";
import type { PgDatabase, PgQueryResultHKT } from "drizzle-orm/pg-core";
import { ideasRepository } from "@/core/db/repositories/ideas";
import { signalOutlooksRepository } from "@/core/db/repositories/signal-outlooks";
import { signalReviewsRepository } from "@/core/db/repositories/signal-reviews";
import type * as schema from "@/core/db/schema";
import { answeredCount, IDEA_CARD_FIELDS, judgementAnswers } from "@/core/research/idea-card";
import { IDEA_STAGE_LABELS, IDEA_STAGE_MEANINGS, nextIdeaStages } from "@/core/research/ideas";
import { SIGNAL_LABELS } from "@/core/research/signals";
import { signalLessons } from "@/core/research/signal-reviews";
import { SignalOutlookDetails } from "./signal-outlook";
import { EVIDENCE_CATEGORIES } from "@/core/sources/evidence";
import { IdeaCardForm } from "./idea-card-form";
import { IdeaStepForm } from "./idea-form";

type Database = PgDatabase<PgQueryResultHKT, typeof schema>;

/** A security's place in the idea pipeline (issue #203), every step with its reason, and the next step. */
export async function IdeaSection({ db, userId, securityId, today }: { db: Database; userId: string; securityId: string; today: string }) {
  const ideas = ideasRepository(db, userId);
  const [history, cards, signals, outlooks, reviews] = await Promise.all([ideas.history(securityId), ideas.cardHistory(securityId), ideas.signals(securityId), signalOutlooksRepository(db, userId).list(securityId), signalReviewsRepository(db, userId).standing()]);
  const lessons = signalLessons(reviews);
  const outlookOf = new Map(outlooks.map((o) => [o.signalId, o]));
  const card = cards[0] ?? null;
  const categoryLabel = (id: string) => EVIDENCE_CATEGORIES.find((c) => c.id === id)?.label ?? id;
  const current = history.at(-1)?.stage ?? null;
  const stages = nextIdeaStages(current).map((s) => ({ value: s, label: IDEA_STAGE_LABELS[s], meaning: IDEA_STAGE_MEANINGS[s] }));
  return (
    <Topic
      id="idea-pipeline"
      title="Idea progress"
      answer={current ? `${IDEA_STAGE_LABELS[current]} since ${fullDate(history.at(-1)!.occurredOn)}` : "Not one of your ideas yet"}
    >
      {history.length === 0 ? (
        <p className="text-sm text-muted">Not one of your ideas yet. Record where you spotted it to start.</p>
      ) : (
        <ol className="flex flex-col gap-2 text-sm">
          {history.map((s) => (
            <li key={s.id}>
              <strong>{IDEA_STAGE_LABELS[s.stage]}</strong> on {fullDate(s.occurredOn)}
              {s.source ? <span className="text-muted"> (from {s.source})</span> : null}: {datesInWords(readableSignal(s.reason), today)}
            </li>
          ))}
        </ol>
      )}
      {signals.length > 0 && (
        <section aria-labelledby="idea-signals" className="mt-3">
          <h4 id="idea-signals" className="font-semibold">
            Signals
          </h4>
          <ul className="mt-2 flex flex-col gap-1 text-sm">
            {signals.map((s) => (
              <li key={s.id}>
                <strong>{SIGNAL_LABELS[s.kind] ?? s.kind}</strong>
                {s.direction === "warning" ? " (warning)" : ""}, {firstDateIs(s) === "figures_end" ? "from figures to" : "known since"} {fullDate(s.firstAvailableOn)}: {datesInWords(readableSignal(s.summary), today)}
                <SignalOutlookDetails outlook={outlookOf.get(s.id) ?? null} lessons={lessons} />
              </li>
            ))}
          </ul>
        </section>
      )}
      <section aria-labelledby="opportunity-card" className="mt-3 flex flex-col gap-2">
        <h4 id="opportunity-card" className="font-semibold">
          Opportunity card
        </h4>
        {card ? (
          <>
            <p className="mt-1 text-sm text-muted">
              Version {card.versionNumber} by {card.source === "ollie" ? "you" : `signal ${card.source}`} on {fullDate(savedDay(card.createdAt))}: {answeredCount(card.answers)} of{" "}
              {IDEA_CARD_FIELDS.length} questions answered
              {judgementAnswers(card.answers).length > 0 ? `, ${judgementAnswers(card.answers).length} resting on judgement rather than a source` : ""}.
              {card.firstAvailableOn && card.answers.first_available.status !== "answered" ? ` First available ${fullDate(card.firstAvailableOn)}.` : ""}
            </p>
            <dl className="mt-2 flex flex-col gap-2 text-sm">
              {IDEA_CARD_FIELDS.map((f) => {
                const a = card.answers[f.key];
                return (
                  <div key={f.key}>
                    <dt className="font-medium">{f.label}</dt>
                    <dd>{a.status === "answered" ? <>{a.text} <span className="text-xs text-muted">({categoryLabel(a.category)})</span></> : <span className="text-muted">Unknown</span>}</dd>
                  </div>
                );
              })}
            </dl>
          </>
        ) : (
          <p className="mt-1 text-sm text-muted">No card yet. Answer what you can; leave the rest unknown.</p>
        )}
        <Fold summary={card ? "Write a new version" : "Write the card"}>
            <IdeaCardForm
              key={securityId}
              securityId={securityId}
              categories={EVIDENCE_CATEGORIES.map((c) => ({ id: c.id, label: `${c.number}. ${c.label}` }))}
              firstAvailableOn={card?.firstAvailableOn ?? ""}
              fields={IDEA_CARD_FIELDS.map((f) => {
                const a = card?.answers[f.key];
                return { key: f.key, label: f.label, text: a?.status === "answered" ? a.text : "", category: a?.status === "answered" ? a.category : "" };
              })}
            />
        </Fold>
      </section>
      <div className="mt-3 border-t border-border pt-4">
        <IdeaStepForm key={`${history.length}`} securityId={securityId} stages={stages} today={today} />
      </div>
    </Topic>
  );
}
