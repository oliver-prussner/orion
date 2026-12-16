import Link from "next/link";
import { connection } from "next/server";
import { Suspense, type ReactNode } from "react";
import { signedInUser } from "@/core/auth/server";
import { auditLogRepository, type AuditEntryRow } from "@/core/db/repositories/audit-log";
import { usersRepository } from "@/core/db/repositories/users";
import { databaseConfigured, getDb } from "@/core/db/server";
import { actionLabel, actorLabel, entityLabel, fieldChanges, parsePage } from "../services/audit-entries";

type SearchParams = Promise<Record<string, string | string[] | undefined>>;
const PAGE_SIZE = 50;

function first(value: string | string[] | undefined): string | undefined {
  return Array.isArray(value) ? value[0] : value;
}

export function AuditLogPage({ searchParams }: { searchParams: SearchParams }) {
  return (
    <section className="mx-auto max-w-6xl px-6 py-10">
      <p className="text-sm">
        <Link href="/settings" className="text-muted underline">
          Settings
        </Link>
      </p>
      <h1 className="mt-1 text-2xl font-semibold tracking-tight">Audit log</h1>
      <p className="mt-2 text-muted">Every change to your data, newest first. Entries cannot be edited or deleted.</p>
      <Suspense fallback={<p className="mt-8 text-sm text-muted">Loading…</p>}>
        <AuditLogContent searchParams={searchParams} />
      </Suspense>
    </section>
  );
}

async function AuditLogContent({ searchParams }: { searchParams: SearchParams }) {
  // Per-user data: always render at request time, never at build.
  await connection();
  if (!databaseConfigured()) return <Notice>The database is not connected in this environment, so there is nothing to show yet.</Notice>;
  const user = await signedInUser();
  if (!user) return <Notice>Please sign in again.</Notice>;

  const params = await searchParams;
  const db = getDb();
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
    <div className="mt-8 flex flex-col gap-6">
      <form action="/settings/audit-log" className="flex flex-wrap items-end gap-3">
        <label className="flex flex-col gap-1 text-sm">
          Record type
          <select name="type" defaultValue={entityType ?? ""} className="rounded border border-border bg-transparent px-2 py-1.5">
            <option value="">All</option>
            {types.map((t) => (
              <option key={t} value={t}>
                {entityLabel(t)}
              </option>
            ))}
          </select>
        </label>
        <button type="submit" className="rounded border border-border px-3 py-1.5 text-sm">
          Show
        </button>
      </form>

      {result.total === 0 ? (
        <Notice>No entries yet.</Notice>
      ) : (
        <>
          <p className="text-sm text-muted">
            {result.total} {result.total === 1 ? "entry" : "entries"}. Times in {timeZone.replaceAll("_", " ")}.
          </p>
          <EntriesTable entries={result.entries} timeZone={timeZone} />
          {result.pageCount > 1 && (
            <nav aria-label="Audit log pages" className="flex items-center gap-4 text-sm">
              {result.page > 1 ? <Link href={href(result.page - 1)}>Newer</Link> : <span className="text-muted">Newer</span>}
              <span>
                Page {result.page} of {result.pageCount}
              </span>
              {result.page < result.pageCount ? <Link href={href(result.page + 1)}>Older</Link> : <span className="text-muted">Older</span>}
            </nav>
          )}
        </>
      )}
    </div>
  );
}

function EntriesTable({ entries, timeZone }: { entries: AuditEntryRow[]; timeZone: string }) {
  const when = new Intl.DateTimeFormat("en-AU", { timeZone, dateStyle: "medium", timeStyle: "short" });
  return (
    <table className="w-full text-left text-sm" aria-label="Audit log entries">
      <thead className="text-muted">
        <tr>
          <th scope="col" className="py-2 pr-4 font-normal">When</th>
          <th scope="col" className="py-2 pr-4 font-normal">Who</th>
          <th scope="col" className="py-2 pr-4 font-normal">What</th>
          <th scope="col" className="py-2 font-normal">Details</th>
        </tr>
      </thead>
      <tbody>
        {entries.map((e) => {
          const changes = fieldChanges(e.before, e.after);
          return (
            <tr key={e.id} className="border-t border-border align-top">
              <td className="py-2 pr-4 whitespace-nowrap">{when.format(e.occurredAt)}</td>
              <td className="py-2 pr-4">{actorLabel(e.actor)}</td>
              <td className="py-2 pr-4">
                {actionLabel(e.action)} {entityLabel(e.entityType).toLowerCase()}
                {e.context && <div className="text-xs text-muted">{e.context}</div>}
              </td>
              <td className="py-2">
                {changes.length === 0 ? (
                  <span className="text-muted">No field details</span>
                ) : (
                  <details>
                    <summary className="cursor-pointer">{changes.length === 1 ? "1 field" : `${changes.length} fields`}</summary>
                    <dl className="mt-2 grid grid-cols-[max-content_1fr] gap-x-4 gap-y-1 text-xs">
                      {changes.map((c) => (
                        <FieldRow key={c.field} label={c.field}>
                          {c.before !== null && <del className="text-muted">{c.before}</del>}
                          {c.before !== null && c.after !== null && " → "}
                          {c.after !== null && <ins className="no-underline">{c.after}</ins>}
                        </FieldRow>
                      ))}
                    </dl>
                  </details>
                )}
              </td>
            </tr>
          );
        })}
      </tbody>
    </table>
  );
}

function FieldRow({ label, children }: { label: string; children: ReactNode }) {
  return (
    <>
      <dt className="text-muted">{label}</dt>
      <dd className="break-all">{children}</dd>
    </>
  );
}

function Notice({ children }: { children: ReactNode }) {
  return <p className="rounded-lg border border-border bg-surface px-4 py-3 text-sm text-muted">{children}</p>;
}
