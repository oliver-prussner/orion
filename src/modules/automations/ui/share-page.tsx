import { connection } from "next/server";
import { Suspense } from "react";
import { automationsToday } from "@/core/automations";
import { PageTitle } from "@/lib/ui/kit";
import { LoadingRows } from "@/lib/ui/loading-screen";
import { sharePrefill } from "../services/share-form";
import { ShareForm } from "./share-form";

type SearchParams = Promise<Record<string, string | string[] | undefined>>;
const first = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v);

/** Where links shared from other apps land (PWA share target, issue #199). */
export function SharePage({ searchParams }: { searchParams: SearchParams }) {
  return (
    <section className="page">
      <PageTitle title="Save a shared link" back={{ href: "/automations?show=news", label: "News" }}>Say which company it is about. Orion keeps it with its source and date, and shows it with that company&rsquo;s news.</PageTitle>
      <div className="mt-6 max-w-xl">
        <Suspense fallback={<LoadingRows heading={false} rows={4} />}>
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
