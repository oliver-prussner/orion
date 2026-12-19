import Link from "next/link";
import { connection } from "next/server";
import { Suspense } from "react";
import { automationsToday } from "@/core/automations";
import { sharePrefill } from "../services/share-form";
import { ShareForm } from "./share-form";

type SearchParams = Promise<Record<string, string | string[] | undefined>>;
const first = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v);

/** Where links shared from other apps land (PWA share target, issue #199). */
export function SharePage({ searchParams }: { searchParams: SearchParams }) {
  return (
    <section className="mx-auto max-w-2xl px-6 py-10">
      <h1 className="text-2xl font-semibold tracking-tight">Save a shared link</h1>
      <p className="mt-2 text-muted">
        Link an article or announcement to the company it is about. It is kept with its source and date, and event automations alert on it. Shown under{" "}
        <Link href="/automations" className="underline">
          Automations
        </Link>
        .
      </p>
      <div className="mt-6">
        <Suspense fallback={<p className="text-sm text-muted">Loading…</p>}>
          <ShareContent searchParams={searchParams} />
        </Suspense>
      </div>
    </section>
  );
}

async function ShareContent({ searchParams }: { searchParams: SearchParams }) {
  await connection();
  const params = await searchParams;
  const prefill = sharePrefill({ title: first(params.title), text: first(params.text), url: first(params.url) });
  return <ShareForm title={prefill.title} url={prefill.url} today={automationsToday()} />;
}
