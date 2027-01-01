import { fullDate } from "@/lib/ui/dates";
import type { ReactNode } from "react";
import { AnalystFieldsSchema, WORRY_LABELS, metricText, type AnalystFields } from "@/core/research/analyst-fields";
import { Section } from "@/lib/ui/kit";
import { addAnalystCatalystAction } from "./analyst-actions";

const Ref = ({ refs }: { refs: readonly (string | undefined)[] }) => {
  const list = refs.filter((r): r is string => !!r);
  return list.length ? (
    <>
      {list.map((r) => (
        <a key={r} href={`#${r}`} className="ml-1 align-super text-xs underline">
          {r}
        </a>
      ))}
    </>
  ) : null;
};

/** The structured analyst fields of a research version (issue #248), or nothing when the file had none. */
export function AnalystSection({ analyst, versionId, published, calendarTitles }: { analyst: unknown; published: boolean; versionId: string; calendarTitles: ReadonlySet<string> }) {
  const parsed = AnalystFieldsSchema.safeParse(analyst);
  if (!parsed.success) return null;
  const a: AnalystFields = parsed.data;
  return (
    <Section title="Analyst view" id="analyst">
      <div className="flex flex-col gap-5 text-[0.9375rem]">
        <Part title="Metrics to track">
          <ul aria-label="Metrics to track" className="card divide-y divide-border px-4">
            {a.metricsToTrack.map((m, i) => (
              <li key={i} className="py-3">
                <div className="flex items-baseline justify-between gap-4">
                  <span className="font-semibold">{m.name}</span>
                  <span className="shrink-0 text-right font-semibold tabular-nums">{m.latest ? metricText(m.latest, m.unit) : "Not given"}</span>
                </div>
                <div className="flex items-baseline justify-between gap-4 text-[0.84375rem] text-muted">
                  <span>
                    {WORRY_LABELS[m.worryIf]}
                    {m.threshold ? ` ${metricText(m.threshold, m.unit)}` : ""}
                  </span>
                  {m.latest && <span className="shrink-0">{m.period}</span>}
                </div>
                <p className="mt-1 text-muted">
                  {m.why}
                  <Ref refs={[m.claimRef]} />
                </p>
              </li>
            ))}
          </ul>
        </Part>

        <Part title="Dates that could move the price">
          {a.catalysts.length === 0 ? (
            <p className="text-muted">None listed.</p>
          ) : (
            <ul aria-label="Catalysts" className="card divide-y divide-border px-4">
              {a.catalysts.map((c, i) => (
                <li key={i} className="flex flex-col items-start gap-2 py-3">
                  <p>
                    <span className="figure font-semibold">{fullDate(c.date)}</span> <span className="text-muted">({c.certainty})</span>
                    <span className="mt-0.5 block">
                      {c.description}
                      {c.whatToWatch ? <span className="text-muted">. Watch: {c.whatToWatch}</span> : null}
                      <Ref refs={[c.claimRef]} />
                    </span>
                  </p>
                  {calendarTitles.has(`${c.date} ${c.description}`) ? (
                    <span className="text-[0.84375rem] text-positive">In the catalyst calendar</span>
                  ) : published ? (
                    <span className="text-[0.84375rem] text-muted">On your calendar while this is your latest accepted report</span>
                  ) : (
                    <form action={addAnalystCatalystAction}>
                      <input type="hidden" name="versionId" value={versionId} />
                      <input type="hidden" name="index" value={i} />
                      <button type="submit" className="rounded border border-border px-3 py-1 text-sm">
                        Add to calendar<span className="sr-only"> {c.description}</span>
                      </button>
                    </form>
                  )}
                </li>
              ))}
            </ul>
          )}
        </Part>

        <Part title="Where Orion disagrees with the market">
          <dl className="card grid gap-px overflow-hidden bg-border md:grid-cols-2">
            <div className="bg-card p-4">
              <dt className="text-[0.84375rem] text-muted">The market thinks</dt>
              <dd className="mt-0.5">{a.variantPerception.consensus}</dd>
            </div>
            <div className="bg-card p-4">
              <dt className="text-[0.84375rem] text-muted">Orion thinks</dt>
              <dd className="mt-0.5">{a.variantPerception.orionView}</dd>
            </div>
            <div className="bg-card p-4 md:col-span-2">
              <dt className="text-[0.84375rem] text-muted">Why they differ</dt>
              <dd className="mt-0.5">
                {a.variantPerception.whyDifferent}
                <Ref refs={a.variantPerception.claimRefs} />
              </dd>
            </div>
          </dl>
        </Part>

        <Part title="If this goes wrong, how">
          <p className="max-w-prose">{a.preMortem.story}</p>
          <p className="mt-2 font-semibold">Early warning signs</p>
          <ul className="mt-1 list-disc pl-5">
            {a.preMortem.earlyWarnings.map((w, i) => (
              <li key={i}>{w}</li>
            ))}
          </ul>
        </Part>

        <Part title="Who owns it">
          <p>
            Directors and management: {a.ownership.insiderPercent ? <span className="figure font-semibold">{a.ownership.insiderPercent}%</span> : "not given"}
            <Ref refs={a.ownership.claimRefs} />
          </p>
          {a.ownership.substantialHolders.length > 0 && (
            <ul className="mt-2 divide-y divide-border border-y border-border">
              {a.ownership.substantialHolders.map((h, i) => (
                <li key={i} className="flex items-baseline justify-between gap-4 py-2">
                  <span>
                    {h.holder}
                    <Ref refs={[h.claimRef]} />
                  </span>
                  <span className="shrink-0 tabular-nums">
                    <span className="figure">{h.percent}%</span> <span className="text-[0.84375rem] text-muted">at {fullDate(h.asOf)}</span>
                  </span>
                </li>
              ))}
            </ul>
          )}
          {a.ownership.notes && <p className="mt-2">{a.ownership.notes}</p>}
        </Part>

        <Part title="How management is paid">
          <p className="max-w-prose">
            {a.incentives.summary}
            <Ref refs={a.incentives.claimRefs} />
          </p>
        </Part>

        {a.baseRates.length > 0 && (
          <Part title="How often this kind of thing works out">
            <ul className="list-disc pl-5">
              {a.baseRates.map((b, i) => (
                <li key={i}>
                  {b.statement}
                  <Ref refs={[b.claimRef]} />
                </li>
              ))}
            </ul>
          </Part>
        )}
      </div>
    </Section>
  );
}

function Part({ title, children }: { title: string; children: ReactNode }) {
  return (
    <div>
      <h3 className="mb-1.5 font-semibold">{title}</h3>
      {children}
    </div>
  );
}
