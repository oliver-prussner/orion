import { Empty, Fold, PageTitle, Section } from "@/lib/ui/kit";
import { notFound } from "next/navigation";
import { connection } from "next/server";
import { Suspense } from "react";
import { z } from "zod";
import { relationshipsRepository } from "@/core/db/repositories/relationships";
import { databaseConfigured } from "@/core/db/server";
import { ENTITY_KIND_LABELS } from "./relationship-choices";
import { describeLink, LinkDetails, LinkEndLink } from "./relationships-section";
import { ReadingSkeleton } from "./reading";
import { requireUserDb } from "@/core/auth/require-user-db";

/**
 * One theme, industry, commodity, macro series, person or unlisted company
 * (issue #204): every company linked to it, current and ended.
 */
export function EntityPage({ params }: { params: Promise<{ entityId: string }> }) {
  return (
    <section className="page">
      <Suspense fallback={<ReadingSkeleton />}>
        <EntityContent params={params} />
      </Suspense>
    </section>
  );
}

async function EntityContent({ params }: { params: Promise<{ entityId: string }> }) {
  await connection();
  const { entityId } = await params;
  if (!databaseConfigured() || !z.uuid().safeParse(entityId).success) notFound();
  const ctx = await requireUserDb();
  if (!ctx.ok) return <p className="text-sm text-muted">{ctx.message}</p>;
  const { db, user } = ctx;
  const repo = relationshipsRepository(db, user.id);
  const entity = await repo.getEntity(entityId);
  if (!entity) notFound();
  const links = await repo.forEntity(entityId);

  const current = links.filter((r) => !r.validTo);
  const ended = links.filter((r) => r.validTo);
  const rows = (list: typeof links) => (
    <ul className="card divide-y divide-border px-4">
      {list.map((r) => {
        const { words, other } = describeLink(r, entityId);
        return (
          <li key={r.id} className="py-3 text-[0.9375rem]">
            <p>
              <span className="text-muted">
                {entity.name} {words}
              </span>{" "}
              <span className="font-semibold">
                <LinkEndLink end={other} />
              </span>
            </p>
            <p className="mt-1.5">
              <LinkDetails r={r} />
            </p>
          </li>
        );
      })}
    </ul>
  );

  return (
    <article className="flex flex-col gap-6">
      <PageTitle back={{ href: "/research/discover?show=themes", label: "Discover" }} title={entity.name}>
        {ENTITY_KIND_LABELS[entity.kind]}
        {entity.description ? `. ${entity.description}` : ""}
      </PageTitle>
      <Section title="Linked companies" action={current.length > 0 ? <span className="text-muted">{current.length}</span> : undefined}>
        {current.length === 0 ? <Empty>Nothing is linked to this now. Add links from a company&apos;s Research tab.</Empty> : rows(current)}
      </Section>
      {ended.length > 0 && <Fold summary={`Ended links (${ended.length})`}>{rows(ended)}</Fold>}
    </article>
  );
}
