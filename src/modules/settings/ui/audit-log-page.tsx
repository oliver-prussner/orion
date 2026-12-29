import Link from "next/link";
import { connection } from "next/server";
import { Suspense, type ReactNode } from "react";
import { auditLogRepository, type AuditEntryRow } from "@/core/db/repositories/audit-log";
import { usersRepository } from "@/core/db/repositories/users";
import { Disclosure } from "@/lib/ui/disclosure";
import { Empty, PageTitle, Section } from "@/lib/ui/kit";
import { LoadingScreen } from "@/lib/ui/loading-screen";
import { actionLabel, actorLabel, contextText, entityLabel, fieldChanges, fieldName, parsePage } from "../services/audit-entries";
import { requireUserDb } from "@/core/auth/require-user-db";

type SearchParams = Promise<Record<string, string | string[] | undefined>>;
const PAGE_SIZE = 50;

function first(value: string | string[] | undefined): string | undefined {
  return Array.isArray(value) ? value[0] : value;
}

export function AuditLogPage({ searchParams }: { searchParams: SearchParams }) {
  return (
    <section className="page">
      <PageTitle title="Activity log" back={{ href: "/settings", label: "Settings" }}>
        Every change to your data, newest first. Nobody can edit or delete these.
      </PageTitle>
      <Suspense fallback={<LoadingScreen parts={[6]} />}>
        <AuditLogContent searchParams={searchParams} />
      </Suspense>
    </section>
  );
}

async function AuditLogContent({ searchParams }: { searchParams: SearchParams }) {
  // Per-user data: always render at request time, never at build.
  await connection();
  const ctx = await requireUserDb();
  if (!ctx.ok) {
    return (
      <div className="mt-6">
        <Empty>{ctx.message}</Empty>
      </div>
    );
  }
  const { db, user } = ctx;

  const params = await searchParams;
  const repo = auditLogRepository(db, user.id);
  const types = await repo.entityTypes();
  const requested = first(params.type);
  const entityType = requested && types.includes(requested) ? requested : undefined;
  const [result, profile] = await Promise.all([
    repo.page({ entityType, page: parsePage(first(params.page)), pageSize: PAGE_SIZE }),
    usersRepository(db, user.id).get(),
  ]);
  const timeZone = profile?.timeZone ?? "Australia/Sydney";
  const href = (page: number) => `/settings/audit-log?${new URLSearchParams({ ...(entityType ? { type: entityType } : {}), page: String(page) })}`;

  return (
    <div className="mt-6 flex max-w-2xl flex-col gap-6">
      <form action="/settings/audit-log" className="flex items-end gap-2.5">
        <label className="flex min-w-0 flex-1 flex-col gap-1.5 text-sm font-medium">
          Show changes to
          <select name="type" defaultValue={entityType ?? ""} className="min-h-11 w-full rounded border border-border px-3">
            <option value="">Everything</option>
            {[...types].sort((a, b) => entityLabel(a).localeCompare(entityLabel(b))).map((t) => (
              <option key={t} value={t}>
                {entityLabel(t)}
              </option>
            ))}
          </select>
        </label>
        <button type="submit" className="min-h-11 rounded border border-border px-4 font-semibold">
          Show
        </button>
      </form>

      {result.total === 0 ? (
        <Empty>Nothing has changed yet.</Empty>
      ) : (
        <>
          {byDay(result.entries, timeZone).map(([day, entries]) => (
            <Section key={day} title={day}>
              <ul aria-label={`Changes on ${day}`} className="card divide-y divide-border px-4">
                {entries.map((e) => (
                  <Entry key={e.id} entry={e} timeZone={timeZone} />
                ))}
              </ul>
            </Section>
          ))}
          <p className="text-sm text-muted">
            {result.total} {result.total === 1 ? "change" : "changes"} in all. Times are in {timeZone.replaceAll("_", " ")}.
          </p>
          {result.pageCount > 1 && (
            <nav aria-label="Activity log pages" className="grid grid-cols-3 items-center text-[0.9375rem]">
              <PageLink href={result.page > 1 ? href(result.page - 1) : null}>Newer</PageLink>
              <span className="text-center text-muted">
                {result.page} of {result.pageCount}
              </span>
              <span className="text-right">
                <PageLink href={result.page < result.pageCount ? href(result.page + 1) : null}>Older</PageLink>
              </span>
            </nav>
          )}
        </>
      )}
    </div>
  );
}

/** "Alert rule" -> "alert rule". Names such as Gmail and Orion keep their capital. */
const lowerFirst = (text: string) => (/^(Gmail|Orion|Claude)/.test(text) ? text : text.charAt(0).toLowerCase() + text.slice(1));

function PageLink({ href, children }: { href: string | null; children: ReactNode }) {
  const look = "inline-flex min-h-11 items-center font-semibold";
  return href ? (
    <Link href={href} className={`${look} text-accent`}>
      {children}
    </Link>
  ) : (
    <span className={`${look} text-muted`}>{children}</span>
  );
}

/** Entries under the day they happened on, in the user's time zone. They arrive newest first. */
function byDay(entries: readonly AuditEntryRow[], timeZone: string): [string, AuditEntryRow[]][] {
  const format = new Intl.DateTimeFormat("en-AU", { timeZone, weekday: "long", day: "numeric", month: "long", year: "numeric" });
  const days = new Map<string, AuditEntryRow[]>();
  for (const e of entries) {
    const day = format.format(e.occurredAt).replace(",", "");
    days.set(day, [...(days.get(day) ?? []), e]);
  }
  return [...days];
}

function Entry({ entry: e, timeZone }: { entry: AuditEntryRow; timeZone: string }) {
  const time = new Intl.DateTimeFormat("en-AU", { timeZone, timeStyle: "short" }).format(e.occurredAt);
  const changes = fieldChanges(e.before, e.after);
  const text = (
    <>
      <span className="min-w-0 flex-1">
        <span className="block font-semibold">
          {actionLabel(e.action)} {lowerFirst(entityLabel(e.entityType))}
        </span>
        <span className="mt-0.5 block text-[0.84375rem] break-words text-muted">
          {actorLabel(e.actor, e)}
          {contextText(e.context) && ` · ${contextText(e.context)}`}
        </span>
      </span>
      <span className="shrink-0 text-[0.84375rem] text-muted">{time}</span>
    </>
  );
  if (changes.length === 0) return <li className="flex min-h-11 gap-3 py-3 text-[0.9375rem]">{text}</li>;
  return (
    <li>
      <Disclosure summary={text}>
        <dl className="flex flex-col gap-2.5 text-sm">
          {changes.map((c) => (
            <div key={c.field}>
              <dt className="text-muted">{fieldName(c.field)}</dt>
              <dd className="break-words">
                {c.before !== null && <del className="text-muted">{c.before}</del>}
                {c.before !== null && c.after !== null && " → "}
                {c.after !== null && <ins className="no-underline">{c.after}</ins>}
              </dd>
            </div>
          ))}
        </dl>
      </Disclosure>
    </li>
  );
}
