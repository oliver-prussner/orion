import Link from "next/link";
import { connection } from "next/server";
import { Suspense } from "react";
import { readableSignal } from "@/core/research/signal-text";
import { requireUserDb } from "@/core/auth/require-user-db";
import { DIGEST_DAYS, automationsToday, loadDailyDigest, type DailyDigest, type DigestItem } from "@/core/automations";
import { companyHref } from "@/lib/company-links";
import { datesInWords } from "@/lib/ui/dates";
import { Approval } from "@/lib/ui/approval";
import { Empty, LinkRow, List, PageTitle, Section } from "@/lib/ui/kit";
import { LoadingScreen } from "@/lib/ui/loading-screen";
import { sydneyTime } from "../services/describe";
import { alertDoneAction, alertNotDoneAction } from "./actions";

/**
 * Daily digest (D-041): the alerts that ask for ollie, act-now first, each
 * cleared with one press. Today's To do list says how many there are and opens
 * this screen; problems with Orion's own data are shown only there.
 */
export function DigestPage() {
  return (
    <section className="page">
      <PageTitle title="Daily digest" back={{ href: "/", label: "Today" }} />
      <Suspense fallback={<LoadingScreen parts={[2, 3]} />}>
        <Content />
      </Suspense>
    </section>
  );
}

async function Content() {
  await connection();
  const ctx = await requireUserDb();
  if (!ctx.ok) {
    return (
      <div className="mt-6">
        <Empty>{ctx.message}</Empty>
      </div>
    );
  }
  return <Digest d={await loadDailyDigest(ctx.db, ctx.user.id, new Date())} />;
}

function headline(d: DailyDigest): string {
  const waiting = d.actNow.length + d.reviewToday.length;
  if (waiting === 0) return "You're all caught up.";
  const count = `${waiting} ${waiting === 1 ? "alert is" : "alerts are"} waiting for you`;
  return d.actNow.length === 0 ? `${count}. None is urgent.` : `${count}, ${d.actNow.length} to act on now.`;
}

function Digest({ d }: { d: DailyDigest }) {
  return (
    <>
      <p className="mt-3 text-lg leading-snug font-medium">{headline(d)}</p>
      <div className="mt-6 flex flex-col gap-7">
        {d.actNow.length > 0 && <Group title="Act now" items={d.actNow} />}
        {d.reviewToday.length > 0 && <Group title="Review today" items={d.reviewToday} />}
        {d.needsReResearch.length > 0 && (
          <Section
            title="Research that may be out of date"
            action={
              <Link className="tap font-semibold text-accent" href="/research#needs-re-research">
                See the queue
              </Link>
            }
          >
            <List label="Research that may be out of date">
              {d.needsReResearch.map((s) => (
                <LinkRow key={s.securityId} href={companyHref(s.securityId)} title={s.code} detail={`${s.reason.charAt(0).toUpperCase()}${datesInWords(s.reason, automationsToday()).slice(1)}.`} />
              ))}
            </List>
          </Section>
        )}
        <p className="max-w-prose text-sm text-muted">
          Unread alerts from the last {DIGEST_DAYS} days. Each is a reason to look, never an instruction to trade. Either answer clears it, and tells Orion which alerts are worth sending.
          {d.forTheRecord > 0 && ` ${d.forTheRecord} routine ${d.forTheRecord === 1 ? "one is" : "ones are"} kept with the rest.`}{" "}
          <Link className="tap font-semibold text-accent" href="/automations">
            See all alerts
          </Link>
        </p>
      </div>
    </>
  );
}

function Group({ title, items }: { title: string; items: readonly DigestItem[] }) {
  return (
    <Section title={title}>
      <ul className="grid grid-cols-1 items-start gap-2.5 lg:grid-cols-2" aria-label={title}>
        {items.map((i) => (
          <li key={i.id}>
            <Approval
              tag={title}
              title={i.title}
              label="Useful"
              answer={{ name: "rating", value: "worth_reading", second: { label: "Not useful", value: "not_useful" } }}
              doneLabel="Done"
              doneText={i.title}
              action={alertDoneAction}
              undo={alertNotDoneAction}
              fields={{ id: i.id }}
              other={
                i.securityId && (
                  <Link className="inline-flex min-h-11 items-center px-1 font-semibold text-accent" href={companyHref(i.securityId)}>
                    Open {i.ticker ?? "the company"}
                  </Link>
                )
              }
            >
              <p>{datesInWords(readableSignal(i.reason), automationsToday())}</p>
              <p className="text-sm text-muted">
                {sydneyTime(new Date(i.raisedAt))}
                {i.pushed && ", sent to your phone"}
              </p>
            </Approval>
          </li>
        ))}
      </ul>
    </Section>
  );
}
