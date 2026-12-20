import Link from "next/link";
import { connection } from "next/server";
import { Suspense } from "react";
import { followedSecurities } from "@/core/briefing/load";
import { comparisonsRepository } from "@/core/db/repositories/comparisons";
import { dateInTimeZone } from "@/core/finance";
import { comparisonsModule } from "../index";
import { CreateComparisonForm } from "./create-comparison-form";
import { Notice } from "./notice";
import { requireUserDb } from "@/core/auth/require-user-db";

export function ComparisonsPage() {
  return (
    <section className="mx-auto max-w-5xl px-6 py-10">
      <h1 className="text-2xl font-semibold tracking-tight">{comparisonsModule.label}</h1>
      <p className="mt-2 text-muted">{comparisonsModule.summary}</p>
      <Suspense fallback={<p className="mt-8 text-sm text-muted">Loading…</p>}>
        <ComparisonsContent />
      </Suspense>
    </section>
  );
}

async function ComparisonsContent() {
  await connection();
  const ctx = await requireUserDb();
  if (!ctx.ok) return <Notice>{ctx.message}</Notice>;
  const { db, user } = ctx;
  const today = dateInTimeZone(new Date(), "Australia/Sydney");
  const [sets, followed] = await Promise.all([comparisonsRepository(db, user.id).listSets(), followedSecurities(db, user.id, today)]);
  const choices = followed
    .map((f) => ({ id: f.id, label: f.code, why: [f.held && "held", f.watched && "watched"].filter(Boolean).join(", ") }))
    .sort((a, b) => a.label.localeCompare(b.label));

  return (
    <div className="mt-8 flex flex-col gap-10">
      <div>
        <h2 className="mb-3 text-lg font-semibold">Your comparisons</h2>
        {sets.length === 0 ? (
          <Notice>No comparisons yet. Create one below.</Notice>
        ) : (
          <ul aria-label="Comparisons" className="flex flex-col gap-2">
            {sets.map((s) => (
              <li key={s.id}>
                <Link href={`/comparisons/${s.id}`} className="underline">
                  {s.name}
                </Link>{" "}
                <span className="text-sm text-muted">{s.memberCount} companies</span>
              </li>
            ))}
          </ul>
        )}
      </div>
      <div>
        <h2 className="mb-3 text-lg font-semibold">New comparison</h2>
        <CreateComparisonForm choices={choices} />
      </div>
    </div>
  );
}
