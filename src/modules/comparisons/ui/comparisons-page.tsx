import { Glide } from "@/lib/ui/glide";
import { connection } from "next/server";
import { Suspense } from "react";
import { requireUserDb } from "@/core/auth/require-user-db";
import { followedSecurities } from "@/core/briefing/load";
import { comparisonsRepository } from "@/core/db/repositories/comparisons";
import { dateInTimeZone } from "@/core/finance";
import { Empty, Fold, LinkRow, List, PageTitle, Section } from "@/lib/ui/kit";
import { CreateComparisonForm } from "./create-comparison-form";

export function ComparisonsPage() {
  return (
    <div className="page flex flex-col gap-7">
      <PageTitle title="Compare" back={{ href: "/more", label: "More" }}>Two or more companies side by side, and which one the figures favour.</PageTitle>
      <Suspense
        fallback={
          <div role="status" aria-label="Loading" className="flex flex-col gap-4">
            <span className="waiting h-6 w-44" />
            <span className="waiting h-32 w-full" />
          </div>
        }
      >
        <ComparisonsContent />
      </Suspense>
    </div>
  );
}

async function ComparisonsContent() {
  await connection();
  const ctx = await requireUserDb();
  if (!ctx.ok) return <Empty>{ctx.message}</Empty>;
  const { db, user } = ctx;
  const today = dateInTimeZone(new Date(), "Australia/Sydney");
  const [sets, followed] = await Promise.all([comparisonsRepository(db, user.id).listSets(), followedSecurities(db, user.id, today)]);
  const choices = followed.map((f) => ({ id: f.id, label: f.code, held: f.held })).sort((a, b) => a.label.localeCompare(b.label));
  const form = <CreateComparisonForm choices={choices} />;
  if (sets.length === 0) {
    return (
      <Section title="Your first comparison">
        <div className="card p-4">{form}</div>
      </Section>
    );
  }
  return (
    <>
      <Section title="Your comparisons">
        <List label="Comparisons">
          {sets.map((s) => (
            <LinkRow key={s.id} href={`/comparisons/${s.id}`} title={<Glide name={`comparison-${s.id}`}>{s.name}</Glide>} detail={`${s.memberCount} companies`} />
          ))}
        </List>
      </Section>
      <Fold summary="New comparison">{form}</Fold>
    </>
  );
}
