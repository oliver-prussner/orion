import Link from "next/link";
import { connection } from "next/server";
import { Suspense, type ReactNode } from "react";
import { DIGEST_DAYS, loadDailyDigest, type DailyDigest, type DigestItem } from "@/core/automations";
import { DAILY_JOBS, loadJobHealth } from "@/core/jobs";
import { sydneyTime } from "../services/describe";
import { markAlertReadAction } from "./actions";
import { requireUserDb } from "@/core/auth/require-user-db";

/** Daily digest (D-041): the alerts that ask for ollie today, act-now first. */
export function DigestPage() {
  return (
    <section className="mx-auto max-w-5xl px-6 py-10">
      <p className="text-sm">
        <Link href="/" className="underline">
          Dashboard
        </Link>
      </p>
      <h1 className="mt-2 text-2xl font-semibold tracking-tight">Daily digest</h1>
      <p className="mt-2 text-muted">
        Unread alerts from the last {DIGEST_DAYS} days that ask for you: &ldquo;Act now&rdquo; first (these are also pushed to your phone, a few a week at most),
        then &ldquo;Review today&rdquo;. Each one is a prompt to review, never an instruction to trade. Routine items wait for the weekly briefing.
      </p>
      <Suspense fallback={<p className="mt-8 text-sm text-muted">Loading…</p>}>
        <Content />
      </Suspense>
    </section>
  );
}

function Notice({ children }: { children: ReactNode }) {
  return <p className="mt-8 rounded border border-border p-4 text-sm">{children}</p>;
}

async function Content() {
  await connection();
  const ctx = await requireUserDb();
  if (!ctx.ok) return <Notice>{ctx.message}</Notice>;
  const { db, user } = ctx;
  const health = await loadJobHealth(db, DAILY_JOBS);
  return <Digest d={await loadDailyDigest(db, user.id, new Date(), health.problems)} />;
}

function Digest({ d }: { d: DailyDigest }) {
  return (
    <div className="mt-8 flex flex-col gap-8">
      <p className="font-medium">{d.headline}</p>
      <Group title="Act now" items={d.actNow} empty="Nothing to act on now." />
      <Group title="Review today" items={d.reviewToday} empty="Nothing to review today." />
      {d.dataHealth.length > 0 && (
        <div>
          <h2 id="data-and-jobs" className="mb-2 text-lg font-semibold">
            Data and scheduled jobs
          </h2>
          <ul className="flex flex-col gap-2 text-sm" aria-labelledby="data-and-jobs">
            {d.dataHealth.map((p) => (
              <li key={`${p.kind}:${p.subject}`} className="rounded-lg border border-border px-4 py-3">
                {p.text}
              </li>
            ))}
          </ul>
          <p className="mt-2 text-sm text-muted">
            Figures built on stale data may be out of date.{" "}
            <Link className="underline" href="/settings#job-health">
              Job details
            </Link>
          </p>
        </div>
      )}
      {d.needsReResearch.length > 0 && (
        <div>
          <h2 id="needs-re-research" className="mb-2 text-lg font-semibold">
            Needs re-research
          </h2>
          <ul className="flex flex-col gap-2 text-sm" aria-labelledby="needs-re-research">
            {d.needsReResearch.map((s) => (
              <li key={s.securityId} className="rounded-lg border border-border px-4 py-3">
                <Link className="font-medium underline" href={`/research/security/${s.securityId}`}>
                  {s.code}
                </Link>{" "}
                <span className="text-muted">{s.held ? "held" : "watched"}</span>
                <p className="mt-1">{s.reason}.</p>
              </li>
            ))}
          </ul>
          <p className="mt-2 text-sm text-muted">
            <Link className="underline" href="/research#needs-re-research">
              The full queue
            </Link>
          </p>
        </div>
      )}
      <p className="text-sm text-muted">
        {d.forTheRecord === 0 ? "No unread items for the record." : `${d.forTheRecord} unread ${d.forTheRecord === 1 ? "item" : "items"} for the record.`}{" "}
        <Link className="underline" href="/automations">
          All alerts
        </Link>
      </p>
    </div>
  );
}

function Group({ title, items, empty }: { title: string; items: DigestItem[]; empty: string }) {
  const id = title.toLowerCase().replace(/\s+/g, "-");
  return (
    <div>
      <h2 id={id} className="mb-2 text-lg font-semibold">
        {title}
      </h2>
      {items.length === 0 ? (
        <p className="text-sm text-muted">{empty}</p>
      ) : (
        <ul className="flex flex-col gap-3" aria-labelledby={id}>
          {items.map((i) => (
            <li key={i.id} className="rounded-lg border border-border px-4 py-3">
              <div className="flex flex-wrap items-center gap-2">
                <span className="font-medium">{i.title}</span>
                <span className="text-xs text-muted">
                  {sydneyTime(new Date(i.raisedAt))}
                  {i.pushed ? " · pushed" : ""}
                </span>
              </div>
              <p className="mt-1 text-sm">{i.reason}</p>
              <div className="mt-2 flex flex-wrap items-center gap-3 text-sm">
                {i.securityId && (
                  <Link className="underline" href={`/research/security/${i.securityId}`}>
                    Review {i.ticker ?? "the company"}
                  </Link>
                )}
                <form action={markAlertReadAction}>
                  <input type="hidden" name="id" value={i.id} />
                  <button type="submit" className="rounded border border-border px-2 py-1 text-xs">
                    Mark read
                  </button>
                </form>
              </div>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
