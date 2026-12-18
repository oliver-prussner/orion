import Link from "next/link";
import { connection } from "next/server";
import { Suspense } from "react";
import { signedInUser } from "@/core/auth/server";
import { comparisonsRepository } from "@/core/db/repositories/comparisons";
import { databaseConfigured, getDb } from "@/core/db/server";
import { comparisonsModule } from "../index";
import { CreateComparisonForm } from "./create-comparison-form";
import { Notice } from "./notice";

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
  if (!databaseConfigured()) return <Notice>The database is not connected in this environment, so there is nothing to show yet.</Notice>;
  const user = await signedInUser();
  if (!user) return <Notice>Please sign in again.</Notice>;
  const sets = await comparisonsRepository(getDb(), user.id).listSets();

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
        <CreateComparisonForm />
      </div>
    </div>
  );
}
