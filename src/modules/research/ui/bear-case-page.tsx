import Link from "next/link";
import { notFound } from "next/navigation";
import { connection } from "next/server";
import { Suspense } from "react";
import { z } from "zod";
import { bearCasesRepository } from "@/core/db/repositories/bear-cases";
import { securityMasterRepository } from "@/core/db/repositories/securities";
import { databaseConfigured } from "@/core/db/server";
import { SEVERITY_LABELS, VERDICT_LABELS } from "@/core/research/bear-case-file";
import { deleteBearCaseDraftAction } from "./bear-case-actions";
import { PublishBearCaseForm } from "./bear-case-forms";
import { ResearchText } from "./research-text";
import { ClaimList } from "./version-page";
import { requireUserDb } from "@/core/auth/require-user-db";

/** One independent bear case (issue #195): its arguments, claims and verdict. */
export function BearCasePage({ params }: { params: Promise<{ bearCaseId: string }> }) {
  return (
    <section className="mx-auto max-w-4xl px-6 py-10">
      <Suspense fallback={<p className="text-sm text-muted">Loading…</p>}>
        <BearCaseContent params={params} />
      </Suspense>
    </section>
  );
}

async function BearCaseContent({ params }: { params: Promise<{ bearCaseId: string }> }) {
  await connection();
  const { bearCaseId } = await params;
  if (!databaseConfigured() || !z.uuid().safeParse(bearCaseId).success) notFound();
  const ctx = await requireUserDb();
  if (!ctx.ok) return <p className="text-sm text-muted">{ctx.message}</p>;
  const { db, user } = ctx;
  const view = await bearCasesRepository(db, user.id).get(bearCaseId);
  if (!view) notFound();
  const b = view.bearCase;
  const security = (await securityMasterRepository(db).findByIdsWithExchange([b.securityId])).get(b.securityId);

  return (
    <article className="flex flex-col gap-6">
      <header className="flex flex-col gap-2">
        <Link href={`/research/security/${b.securityId}#bear-case`} className="text-sm text-muted underline">
          {security ? `${security.name} (${security.exchangeCode}: ${security.ticker})` : "Back"}
        </Link>
        <h1 className="text-2xl font-semibold tracking-tight">Bear case {b.versionNumber}</h1>
        <p className="text-sm text-muted">
          {b.status === "published" ? `Published ${b.publishedAt!.toISOString().slice(0, 10)}` : "Draft: check every argument against its sources, then publish"} · as of {b.asOf} ·{" "}
          {b.producedBy}
        </p>
        <p className="text-lg font-medium">{VERDICT_LABELS[b.verdict]}</p>
        <p>{b.summary}</p>
      </header>

      {view.arguments.map((a, i) => (
        <section key={i} aria-labelledby={`argument-${i}`} className="flex flex-col gap-2">
          <h2 id={`argument-${i}`} className="text-lg font-semibold">
            {i + 1}. {a.title} <span className="text-sm font-normal text-muted">{SEVERITY_LABELS[a.severity]}</span>
          </h2>
          <ResearchText text={a.body} />
          <p className="text-sm">
            <span className="font-medium">What would prove it wrong: </span>
            {a.whatWouldProveItWrong}
          </p>
          <ClaimList claims={a.claims} />
        </section>
      ))}

      <section aria-labelledby="market-right" className="flex flex-col gap-2">
        <h2 id="market-right" className="text-lg font-semibold">
          Why the market might be right
        </h2>
        <p className="whitespace-pre-wrap text-sm">{b.whyTheMarketMightBeRight}</p>
      </section>

      {b.status === "draft" && (
        <div className="flex flex-wrap items-center gap-4 border-t border-border pt-4">
          <PublishBearCaseForm bearCaseId={b.id} />
          <form action={deleteBearCaseDraftAction}>
            <input type="hidden" name="bearCaseId" value={b.id} />
            <input type="hidden" name="securityId" value={b.securityId} />
            <button type="submit" className="rounded border border-border px-3 py-1.5 text-sm text-red-600">
              Delete draft
            </button>
          </form>
        </div>
      )}
    </article>
  );
}
