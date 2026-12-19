import { AnalystFieldsSchema, WORRY_LABELS, type AnalystFields } from "@/core/research/analyst-fields";
import { addAnalystCatalystAction } from "./analyst-actions";

const Ref = ({ refs }: { refs: readonly (string | undefined)[] }) => {
  const list = refs.filter((r): r is string => !!r);
  return list.length ? <span className="text-muted"> [{list.join(", ")}]</span> : null;
};

/** The structured analyst fields of a research version (issue #248), or nothing when the file had none. */
export function AnalystSection({ analyst, versionId, calendarTitles }: { analyst: unknown; versionId: string; calendarTitles: ReadonlySet<string> }) {
  const parsed = AnalystFieldsSchema.safeParse(analyst);
  if (!parsed.success) return null;
  const a: AnalystFields = parsed.data;
  return (
    <section aria-labelledby="analyst" className="flex flex-col gap-4">
      <h2 id="analyst" className="text-lg font-semibold">
        Analyst view
      </h2>

      <div>
        <h3 className="font-semibold">Metrics to track</h3>
        <table className="mt-1 w-full text-sm">
          <thead>
            <tr className="text-left text-muted">
              <th className="py-1 pr-3 font-normal">Metric</th>
              <th className="py-1 pr-3 font-normal">Latest</th>
              <th className="py-1 pr-3 font-normal">Watch</th>
              <th className="py-1 font-normal">Why</th>
            </tr>
          </thead>
          <tbody>
            {a.metricsToTrack.map((m, i) => (
              <tr key={i} className="border-t border-border align-top">
                <td className="py-1 pr-3">{m.name}</td>
                <td className="py-1 pr-3">{m.latest ? `${m.latest}${m.unit ? ` ${m.unit}` : ""} (${m.period})` : "Not given"}</td>
                <td className="py-1 pr-3">
                  {WORRY_LABELS[m.worryIf]}
                  {m.threshold ? ` ${m.threshold}${m.unit ? ` ${m.unit}` : ""}` : ""}
                </td>
                <td className="py-1">
                  {m.why}
                  <Ref refs={[m.claimRef]} />
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <div>
        <h3 className="font-semibold">Catalysts</h3>
        {a.catalysts.length === 0 ? (
          <p className="text-sm text-muted">None listed.</p>
        ) : (
          <ul className="mt-1 flex flex-col gap-2 text-sm">
            {a.catalysts.map((c, i) => (
              <li key={i} className="flex flex-wrap items-baseline gap-2">
                <span>
                  <strong>{c.date}</strong> ({c.certainty}): {c.description}
                  {c.whatToWatch ? <span className="text-muted">. Watch: {c.whatToWatch}</span> : null}
                  <Ref refs={[c.claimRef]} />
                </span>
                {calendarTitles.has(`${c.date} ${c.description}`) ? (
                  <span className="text-muted">In the catalyst calendar</span>
                ) : (
                  <form action={addAnalystCatalystAction}>
                    <input type="hidden" name="versionId" value={versionId} />
                    <input type="hidden" name="index" value={i} />
                    <button type="submit" className="rounded border border-border px-2 py-0.5 text-xs" aria-label={`Add to catalyst calendar: ${c.description}`}>
                      Add to calendar
                    </button>
                  </form>
                )}
              </li>
            ))}
          </ul>
        )}
      </div>

      <div className="text-sm">
        <h3 className="font-semibold">Ownership</h3>
        <p>
          Directors and management: {a.ownership.insiderPercent ? `${a.ownership.insiderPercent}%` : "not given"}
          <Ref refs={a.ownership.claimRefs} />
        </p>
        {a.ownership.substantialHolders.length > 0 && (
          <ul className="list-disc pl-5">
            {a.ownership.substantialHolders.map((h, i) => (
              <li key={i}>
                {h.holder}: {h.percent}% (as of {h.asOf})
                <Ref refs={[h.claimRef]} />
              </li>
            ))}
          </ul>
        )}
        {a.ownership.notes && <p>{a.ownership.notes}</p>}
      </div>

      <div className="text-sm">
        <h3 className="font-semibold">Management incentives</h3>
        <p>
          {a.incentives.summary}
          <Ref refs={a.incentives.claimRefs} />
        </p>
      </div>

      <div className="text-sm">
        <h3 className="font-semibold">Variant perception</h3>
        <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1">
          <dt className="text-muted">The market</dt>
          <dd>{a.variantPerception.consensus}</dd>
          <dt className="text-muted">Orion</dt>
          <dd>{a.variantPerception.orionView}</dd>
          <dt className="text-muted">Why different</dt>
          <dd>
            {a.variantPerception.whyDifferent}
            <Ref refs={a.variantPerception.claimRefs} />
          </dd>
        </dl>
      </div>

      {a.baseRates.length > 0 && (
        <div className="text-sm">
          <h3 className="font-semibold">Base rates</h3>
          <ul className="list-disc pl-5">
            {a.baseRates.map((b, i) => (
              <li key={i}>
                {b.statement}
                <Ref refs={[b.claimRef]} />
              </li>
            ))}
          </ul>
        </div>
      )}

      <div className="text-sm">
        <h3 className="font-semibold">Pre-mortem</h3>
        <p>{a.preMortem.story}</p>
        <p className="mt-1 text-muted">Early warning signs:</p>
        <ul className="list-disc pl-5">
          {a.preMortem.earlyWarnings.map((w, i) => (
            <li key={i}>{w}</li>
          ))}
        </ul>
      </div>
    </section>
  );
}
