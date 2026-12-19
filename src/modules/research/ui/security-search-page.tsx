import Link from "next/link";
import { connection } from "next/server";
import { Suspense } from "react";
import { signedInUser } from "@/core/auth/server";
import { securityMasterRepository } from "@/core/db/repositories/securities";
import { databaseConfigured, getDb } from "@/core/db/server";
import { addSecurityAction } from "./search-actions";

type SearchParams = Promise<Record<string, string | string[] | undefined>>;
const first = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v);

/** Security search (roadmap B1, issue #23): Orion's security master, with a way to add a listing it has not seen. */
export function SecuritySearchPage({ searchParams }: { searchParams: SearchParams }) {
  return (
    <section className="mx-auto max-w-5xl px-6 py-10">
      <p className="text-sm">
        <Link href="/research" className="underline">
          Research
        </Link>
      </p>
      <h1 className="mt-2 text-2xl font-semibold tracking-tight">Find a security</h1>
      <p className="mt-2 text-muted">Search every ASX and US listing Orion knows, by code or company name, and open its page.</p>
      <Suspense fallback={<p className="mt-8 text-sm text-muted">Loading…</p>}>
        <SearchContent searchParams={searchParams} />
      </Suspense>
    </section>
  );
}

async function SearchContent({ searchParams }: { searchParams: SearchParams }) {
  await connection();
  if (!databaseConfigured()) return <p className="mt-8 text-sm text-muted">The database is not connected in this environment.</p>;
  const user = await signedInUser();
  if (!user) return <p className="mt-8 text-sm text-muted">Please sign in again.</p>;
  const params = await searchParams;
  const query = (first(params.q) ?? "").trim().slice(0, 60);
  const error = first(params.error);
  const results = query ? await securityMasterRepository(getDb()).search(query, 20) : [];
  const exact = results.some((r) => r.ticker.toUpperCase() === query.toUpperCase());
  const looksLikeCode = /^[A-Za-z0-9][A-Za-z0-9.\-]{0,9}$/.test(query);

  return (
    <div className="mt-8 flex flex-col gap-8">
      <form action="/research/search" className="flex flex-wrap items-end gap-3" role="search">
        <label className="flex flex-col gap-1 text-sm">
          Ticker or name
          <input name="q" type="search" defaultValue={query} maxLength={60} className="rounded border border-border bg-transparent px-2 py-1.5" />
        </label>
        <button type="submit" className="rounded border border-border px-3 py-1.5 text-sm">
          Search
        </button>
      </form>

      {query && (
        <div>
          <h2 className="mb-2 text-lg font-semibold">Results</h2>
          {results.length === 0 ? (
            <p className="text-sm text-muted">Nothing in Orion matches &ldquo;{query}&rdquo;.</p>
          ) : (
            <table className="w-full text-sm">
              <caption className="sr-only">Securities matching {query}</caption>
              <thead>
                <tr className="border-b border-border text-left text-muted">
                  <th scope="col" className="py-2 pr-4 font-medium">
                    Code
                  </th>
                  <th scope="col" className="py-2 pr-4 font-medium">
                    Name
                  </th>
                  <th scope="col" className="py-2 pr-4 font-medium">
                    Exchange
                  </th>
                  <th scope="col" className="py-2 font-medium">
                    Currency
                  </th>
                </tr>
              </thead>
              <tbody>
                {results.map((s) => (
                  <tr key={s.id} className="border-b border-border">
                    <th scope="row" className="py-2 pr-4 text-left font-medium">
                      <Link href={`/research/security/${s.id}`} className="underline">
                        {s.ticker}
                      </Link>
                    </th>
                    <td className="py-2 pr-4">{s.name}</td>
                    <td className="py-2 pr-4">{s.exchangeCode}</td>
                    <td className="py-2">{s.currency}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      )}

      {(error || (query && !exact && looksLikeCode)) && (
        <form action={addSecurityAction} className="flex flex-col gap-3 rounded-lg border border-border p-4" aria-labelledby="add-security">
          <h2 id="add-security" className="text-lg font-semibold">
            Add a listing Orion has not seen
          </h2>
          <p className="text-sm text-muted">
            No free data source lists every ASX company, so type the company name as it appears on the exchange. Prices start loading in the nightly sync.
          </p>
          {error && (
            <p role="alert" className="text-sm text-red-600">
              {error}
            </p>
          )}
          <div className="grid gap-3 sm:grid-cols-4">
            <label className="flex flex-col gap-1 text-sm">
              Exchange
              <select name="exchange" defaultValue="ASX" className="rounded border border-border bg-transparent px-2 py-1.5">
                <option value="ASX">ASX</option>
                <option value="NASDAQ">NASDAQ</option>
                <option value="NYSE">NYSE</option>
              </select>
            </label>
            <label className="flex flex-col gap-1 text-sm">
              Code
              <input name="code" defaultValue={looksLikeCode ? query.toUpperCase() : ""} maxLength={10} required className="rounded border border-border bg-transparent px-2 py-1.5" />
            </label>
            <label className="flex flex-col gap-1 text-sm">
              Company name
              <input name="name" maxLength={200} required className="rounded border border-border bg-transparent px-2 py-1.5" />
            </label>
            <label className="flex flex-col gap-1 text-sm">
              Type
              <select name="type" defaultValue="stock" className="rounded border border-border bg-transparent px-2 py-1.5">
                <option value="stock">Shares</option>
                <option value="etf">ETF</option>
              </select>
            </label>
          </div>
          <div>
            <button type="submit" className="rounded border border-border px-3 py-1.5 text-sm">
              Add and open
            </button>
          </div>
        </form>
      )}
    </div>
  );
}
