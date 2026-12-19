import Link from "next/link";
import { notFound } from "next/navigation";
import { connection } from "next/server";
import { Suspense } from "react";
import { z } from "zod";
import { relationshipsRepository } from "@/core/db/repositories/relationships";
import { databaseConfigured } from "@/core/db/server";
import { ENTITY_KIND_LABELS } from "./relationship-choices";
import { describeLink, LinkDetails, LinkEndLink } from "./relationships-section";
import { requireUserDb } from "@/core/auth/require-user-db";

/**
 * One theme, industry, commodity, macro series, person or unlisted company
 * (issue #204): every company linked to it, current and ended.
 */
export function EntityPage({ params }: { params: Promise<{ entityId: string }> }) {
  return (
    <section className="mx-auto max-w-4xl px-6 py-10">
      <Suspense fallback={<p className="text-sm text-muted">Loading…</p>}>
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

  return (
    <article className="flex flex-col gap-6">
      <header>
        <p className="text-sm">
          <Link href="/research" className="underline">
            Research
          </Link>
        </p>
        <h1 className="mt-2 text-2xl font-semibold tracking-tight">
          {entity.name} <span className="text-base font-normal text-muted">{ENTITY_KIND_LABELS[entity.kind]}</span>
        </h1>
        {entity.description && <p className="mt-2 text-muted">{entity.description}</p>}
      </header>
      <section aria-labelledby="entity-links" className="flex flex-col gap-3">
        <h2 id="entity-links" className="text-lg font-semibold">
          Linked companies
        </h2>
        {links.length === 0 ? (
          <p className="text-sm text-muted">Nothing is linked to this yet. Add links from a company&apos;s research page.</p>
        ) : (
          <ul className="flex flex-col gap-2 text-sm">
            {links.map((r) => {
              const { words, other } = describeLink(r, entityId);
              return (
                <li key={r.id} className="flex flex-col border-t border-border pt-2">
                  <span>
                    {entity.name} {words} <LinkEndLink end={other} />
                  </span>
                  <LinkDetails r={r} />
                </li>
              );
            })}
          </ul>
        )}
      </section>
    </article>
  );
}
