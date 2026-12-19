import type { PgDatabase, PgQueryResultHKT } from "drizzle-orm/pg-core";
import { ideasRepository } from "@/core/db/repositories/ideas";
import type * as schema from "@/core/db/schema";
import { IDEA_STAGE_LABELS, IDEA_STAGE_MEANINGS, nextIdeaStages } from "@/core/research/ideas";
import { IdeaStepForm } from "./idea-form";

type Database = PgDatabase<PgQueryResultHKT, typeof schema>;

/** A security's place in the idea pipeline (issue #203), every step with its reason, and the next step. */
export async function IdeaSection({ db, userId, securityId, today }: { db: Database; userId: string; securityId: string; today: string }) {
  const history = await ideasRepository(db, userId).history(securityId);
  const current = history.at(-1)?.stage ?? null;
  const stages = nextIdeaStages(current).map((s) => ({ value: s, label: IDEA_STAGE_LABELS[s], meaning: IDEA_STAGE_MEANINGS[s] }));
  return (
    <section aria-labelledby="idea-pipeline" className="mt-10">
      <h2 id="idea-pipeline" className="text-lg font-semibold">
        Idea pipeline
      </h2>
      {history.length === 0 ? (
        <p className="mt-2 text-sm text-muted">Not in the idea pipeline. Record where you spotted it to start.</p>
      ) : (
        <ol className="mt-2 flex flex-col gap-2 text-sm">
          {history.map((s) => (
            <li key={s.id}>
              <strong>{IDEA_STAGE_LABELS[s.stage]}</strong> on {s.occurredOn}
              {s.source ? <span className="text-muted"> (from {s.source})</span> : null}: {s.reason}
            </li>
          ))}
        </ol>
      )}
      <div className="mt-3">
        <IdeaStepForm key={`${history.length}`} securityId={securityId} stages={stages} today={today} />
      </div>
    </section>
  );
}
