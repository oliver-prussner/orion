import { codeKeys, searchKeys } from "@/lib/ui/code-keys";
import { companyHref } from "@/lib/company-links";
import { Empty, LinkRow, List, PageTitle, Section } from "@/lib/ui/kit";
import { connection } from "next/server";
import { Suspense } from "react";
import { securityMasterRepository } from "@/core/db/repositories/securities";
import { addSecurityAction } from "./search-actions";
import { requireUserDb } from "@/core/auth/require-user-db";
import { LoadingScreen } from "@/lib/ui/loading-screen";

type SearchParams = Promise<Record<string, string | string[] | undefined>>;
const first = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v);

/** Security search (roadmap B1, issue #23): Orion's security master, with a way to add a listing it has not seen. */
export function SecuritySearchPage({ searchParams }: { searchParams: SearchParams }) {
  return (
    <section className="page">
      <PageTitle back={{ href: "/research", label: "Companies" }} title="Find a company">
        Every ASX and US listing Orion knows, by code or company name.
      </PageTitle>
      <Suspense fallback={<LoadingScreen parts={["form"]} className="mt-5" />}>
        <SearchContent searchParams={searchParams} />
      </Suspense>
    </section>
  );
}

async function SearchContent({ searchParams }: { searchParams: SearchParams }) {
  await connection();
  const ctx = await requireUserDb();
  if (!ctx.ok) return <p className="mt-8 text-sm text-muted">{ctx.message}</p>;
  const { db } = ctx;
  const params = await searchParams;
  const query = (first(params.q) ?? "").trim().slice(0, 60);
  const error = first(params.error);
  const results = query ? await securityMasterRepository(db).search(query, 20) : [];
  const exact = results.some((r) => r.ticker.toUpperCase() === query.toUpperCase());
  const looksLikeCode = /^[A-Za-z0-9][A-Za-z0-9.\-]{0,9}$/.test(query);

  return (
    <div className="mt-5 flex flex-col gap-6">
      <form action="/research/search" className="flex items-end gap-2" role="search">
        <label className="flex min-w-0 flex-1 flex-col gap-1 text-[0.9375rem] md:max-w-md">
          Ticker or name
          <input name="q" {...searchKeys} type="search" defaultValue={query} maxLength={60} placeholder="NXT or NEXTDC" className="h-11 w-full rounded border border-border px-3" />
        </label>
        <button type="submit" className="btn-primary shrink-0">
          Search
        </button>
      </form>

      {!query && <p className="text-[0.9375rem] text-muted">Not here yet? Search its code first, then you can add it.</p>}

      {query && (
        <Section title={results.length === 0 ? "No match" : results.length === 1 ? "1 match" : `${results.length} matches`}>
          {results.length === 0 ? (
            <Empty>Nothing in Orion matches &ldquo;{query}&rdquo;.</Empty>
          ) : (
            <List label={`Securities matching ${query}`}>
              {results.map((s) => (
                <LinkRow
                  key={s.id}
                  href={companyHref(s.id)}
                  tag={<span className="figure w-14 shrink-0 font-semibold">{s.ticker}</span>}
                  title={<span className="font-normal">{s.name}</span>}
                  detail={`${s.exchangeCode}, in ${s.currency}`}
                />
              ))}
            </List>
          )}
        </Section>
      )}

      {(error || (query && !exact && looksLikeCode)) && (
        <form action={addSecurityAction} className="card flex flex-col gap-4 p-4" aria-labelledby="add-security">
          <h2 id="add-security" className="text-lg font-semibold">
            Add a listing Orion has not seen
          </h2>
          <p className="text-[0.9375rem] text-muted">
            No free data source lists every ASX company, so type the company name as it appears on the exchange. Prices start loading in the nightly sync.
          </p>
          {error && (
            <p role="alert" className="text-sm text-negative">
              {error}
            </p>
          )}
          <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
            <label className="flex flex-col gap-1 text-[0.9375rem]">
              Exchange
              <select name="exchange" defaultValue="ASX" className="h-11 w-full rounded border border-border px-3">
                <option value="ASX">ASX</option>
                <option value="NASDAQ">NASDAQ</option>
                <option value="NYSE">NYSE</option>
              </select>
            </label>
            <label className="flex flex-col gap-1 text-[0.9375rem]">
              Code
              <input name="code" {...codeKeys} defaultValue={looksLikeCode ? query.toUpperCase() : ""} maxLength={10} required className="h-11 w-full rounded border border-border px-3" />
            </label>
            <label className="col-span-2 flex flex-col gap-1 text-[0.9375rem] md:col-span-1">
              Company name
              <input name="name" maxLength={200} required className="h-11 w-full rounded border border-border px-3" />
            </label>
            <label className="flex flex-col gap-1 text-[0.9375rem]">
              Type
              <select name="type" defaultValue="stock" className="h-11 w-full rounded border border-border px-3">
                <option value="stock">Shares</option>
                <option value="etf">ETF</option>
              </select>
            </label>
          </div>
          <div>
            <button type="submit" className="btn-primary">
              Add and open
            </button>
          </div>
        </form>
      )}
    </div>
  );
}
