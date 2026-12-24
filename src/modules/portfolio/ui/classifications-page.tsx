import Link from "next/link";
import { connection } from "next/server";
import { Suspense } from "react";
import { requireUserDb } from "@/core/auth/require-user-db";
import { securityMasterRepository } from "@/core/db/repositories/securities";
import { weightedClassificationsRepository, type ClassificationTree } from "@/core/db/repositories/weighted-classifications";
import { classifiedAllocation, dateInTimeZone, type Decimal } from "@/core/finance";
import { portfolioSnapshot } from "@/core/portfolio";
import { allocationHoldings, type AllocationHolding } from "../services/allocation";
import { createClassificationAction, removeClassificationAction, setSplitAction, setTargetsAction } from "./classification-actions";
import { ClassificationForm } from "./classification-form";
import { ClassifiedTable } from "./classified-table";
import { Notice } from "./exposure-table";

const input = "w-20 rounded border border-border bg-transparent px-2 py-1";
const pct = (d: Decimal | null | undefined) => (d ? d.times(100).toDecimalPlaces(2).toString() : "");

/** Weighted classifications (issue #240): ollie's own categories, targets and how each holding splits across them. */
export function ClassificationsPage() {
  return (
    <section className="mx-auto max-w-5xl px-6 py-10">
      <p className="text-sm">
        <Link href="/portfolio" className="underline">
          Portfolio
        </Link>{" "}
        ·{" "}
        <Link href="/portfolio/allocation" className="underline">
          Allocation
        </Link>
      </p>
      <h1 className="mt-2 text-2xl font-semibold tracking-tight">Your classifications</h1>
      <p className="mt-2 max-w-3xl text-muted">
        Group your holdings your own way, such as by commodity or region, split a holding across categories by weight (a miner 60% gold and 40% copper, an ETF by region),
        and set a target share for each category to see how far you are from it. Whatever is not split counts as not classified.
      </p>
      <Suspense fallback={<p className="mt-8 text-sm text-muted">Loading…</p>}>
        <ClassificationsContent />
      </Suspense>
    </section>
  );
}

async function ClassificationsContent() {
  await connection();
  const ctx = await requireUserDb();
  if (!ctx.ok) return <Notice>{ctx.message}</Notice>;
  const { db, user } = ctx;
  const [trees, snapshot] = await Promise.all([weightedClassificationsRepository(db, user.id).list(), portfolioSnapshot(db, user.id, dateInTimeZone(new Date(), "Australia/Sydney"))]);
  const healthy = snapshot.accounts.filter((a) => !a.problem);
  const ids = [...new Set(healthy.flatMap((a) => (a.valuation?.holdings ?? []).map((h) => h.securityId)))];
  const securities = await securityMasterRepository(db).findByIdsWithExchange(ids);
  const { holdings } = allocationHoldings(healthy, securities);
  const held = [...new Map(holdings.map((h) => [h.securityId, h])).values()].sort((a, b) => a.ticker.localeCompare(b.ticker));

  return (
    <div className="mt-8 flex flex-col gap-10">
      <section aria-labelledby="new-classification" className="flex flex-col gap-2">
        <h2 id="new-classification" className="text-lg font-semibold">
          Add a classification
        </h2>
        <ClassificationForm action={createClassificationAction} label="Add a classification" button="Add">
          <label className="flex flex-col gap-1">
            Name
            <input name="name" required maxLength={60} placeholder="e.g. Commodity" className="rounded border border-border bg-transparent px-2 py-1" />
          </label>
          <label className="flex min-w-64 flex-1 flex-col gap-1">
            Categories, separated by commas
            <input name="categories" required placeholder="e.g. Gold, Copper, Lithium, Other" className="rounded border border-border bg-transparent px-2 py-1" />
          </label>
        </ClassificationForm>
      </section>
      {trees.length === 0 && <Notice>No classifications yet.</Notice>}
      {trees.map((tree) => (
        <TreeSection key={tree.id} tree={tree} holdings={holdings} held={held} />
      ))}
    </div>
  );
}

function TreeSection({ tree, holdings, held }: { tree: ClassificationTree; holdings: AllocationHolding[]; held: AllocationHolding[] }) {
  const headingId = `tree-${tree.id}`;
  const rows = classifiedAllocation(holdings, tree.splits, tree.categories);
  return (
    <section aria-labelledby={headingId} className="flex flex-col gap-4 rounded-lg border border-border p-4">
      <h2 id={headingId} className="text-lg font-semibold">
        {tree.name}
      </h2>
      {holdings.length > 0 ? <ClassifiedTable caption={`${tree.name}, all accounts`} rows={rows} /> : <Notice>No priced holdings yet.</Notice>}

      <ClassificationForm action={setTargetsAction} label={`Targets for ${tree.name}`} button="Save targets">
        <input type="hidden" name="treeId" value={tree.id} />
        {tree.categories.map((c) => (
          <label key={c.id} className="flex flex-col gap-1">
            {c.name} target %
            <input name={`target:${c.id}`} inputMode="decimal" defaultValue={pct(c.target)} className={input} />
          </label>
        ))}
      </ClassificationForm>

      {held.length > 0 && (
        <details className="text-sm" open={held.some((h) => !tree.splits.has(h.securityId))}>
          <summary className="cursor-pointer font-medium">How each holding splits</summary>
          <ul className="mt-2 flex flex-col gap-2">
            {held.map((h) => {
              const split = new Map((tree.splits.get(h.securityId) ?? []).map((p) => [p.category, p.weight]));
              return (
                <li key={h.securityId}>
                  <ClassificationForm action={setSplitAction} label={`${tree.name} split of ${h.ticker}`} button="Save">
                    <input type="hidden" name="treeId" value={tree.id} />
                    <input type="hidden" name="securityId" value={h.securityId} />
                    <span className="w-20 self-center font-medium">{h.ticker}</span>
                    {tree.categories.map((c) => (
                      <label key={c.id} className="flex flex-col gap-1">
                        {c.name} %
                        <input name={`weight:${c.id}`} inputMode="decimal" defaultValue={pct(split.get(c.name))} className={input} />
                      </label>
                    ))}
                  </ClassificationForm>
                </li>
              );
            })}
          </ul>
        </details>
      )}

      <ClassificationForm action={removeClassificationAction} label={`Remove ${tree.name}`} button={`Remove ${tree.name}`}>
        <input type="hidden" name="treeId" value={tree.id} />
      </ClassificationForm>
    </section>
  );
}
