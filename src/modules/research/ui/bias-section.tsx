import type { Db } from "@/core/db/client";
import type { PlainDate } from "@/core/finance";
import { BIAS_LABELS } from "@/core/research/bias-checks";
import { biasFlagsFor } from "@/core/research/bias-inputs";

/**
 * Bias checks for one security (issue #197): flags from ollie's own theses,
 * decisions, trades and the stored prices, each with the records behind it.
 */
export async function BiasSection({ db, userId, securityId, today }: { db: Db; userId: string; securityId: string; today: PlainDate }) {
  const flags = await biasFlagsFor(db, userId, securityId, today);
  return (
    <section aria-labelledby="bias-checks" className="flex flex-col gap-3">
      <h2 id="bias-checks" className="text-lg font-semibold">
        Bias checks
      </h2>
      <p className="text-sm text-muted">
        Rules over your own theses, decisions and trades against stored prices. A flag is a prompt to look again, not a verdict. An automation can send these as a weekly review.
      </p>
      {flags.length === 0 ? (
        <p className="text-sm">No flags.</p>
      ) : (
        <ul className="flex flex-col gap-2 text-sm">
          {flags.map((f) => (
            <li key={`${f.kind}-${f.records.join("-")}`} className="border-l-2 border-amber-500 pl-3">
              <strong>{BIAS_LABELS[f.kind]}</strong> <span className="text-muted">({f.on})</span>
              <p>{f.message}</p>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
