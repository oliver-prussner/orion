import { connection } from "next/server";
import { Suspense } from "react";
import { PageLoading } from "./page-loading";
import { requireUserDb } from "@/core/auth/require-user-db";
import { securityMasterRepository } from "@/core/db/repositories/securities";
import { weightedClassificationsRepository, type ClassificationTree } from "@/core/db/repositories/weighted-classifications";
import { classifiedAllocation, dateInTimeZone, type Decimal } from "@/core/finance";
import { portfolioSnapshot } from "@/core/portfolio";
import { allocationHoldings, type AllocationHolding } from "../services/allocation";
import { createClassificationAction, removeClassificationAction, setSplitAction, setTargetsAction } from "./classification-actions";
import { ClassificationForm } from "./classification-form";
import { ClassifiedList } from "./classified-list";
import { Empty, Fold, PageTitle, Tag } from "@/lib/ui/kit";
import { Notice } from "./exposure-table";

const input = "figure w-full min-w-0 rounded border border-border bg-transparent px-2 py-1";
const pct = (d: Decimal | null | undefined) => (d ? d.times(100).toDecimalPlaces(2).toString() : "");

/** Weighted classifications (issue #240): ollie's own categories, targets and how each holding splits across them. */
export function ClassificationsPage() {
  return (
    <section className="page">
      <PageTitle title="Your own groups" back={{ href: "/portfolio", label: "Portfolio" }}>
        Sort what you own your way, such as by commodity or region, and see how far each group is from the share you want.
      </PageTitle>
      <Suspense fallback={<PageLoading />}>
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
    <div className="mt-6 flex flex-col gap-10">
      {trees.map((tree) => (
        <Tree key={tree.id} tree={tree} holdings={holdings} held={held} />
      ))}
      <details className="card px-4 text-[0.9375rem]" open={trees.length === 0}>
        <summary className="flex min-h-11 cursor-pointer items-center font-semibold">Add a way to group</summary>
        <div className="pt-1 pb-4">
          <ClassificationForm action={createClassificationAction} label="Add a way to group" button="Add it" primary>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-[1fr_2fr]">
              <label className="flex flex-col gap-1">
                Name
                <input name="name" required maxLength={60} placeholder="e.g. Commodity" className="w-full rounded border border-border bg-transparent px-2 py-1" />
              </label>
              <label className="flex flex-col gap-1">
                Groups, separated by commas
                <input name="categories" required placeholder="e.g. Gold, Copper, Lithium, Other" className="w-full rounded border border-border bg-transparent px-2 py-1" />
              </label>
            </div>
          </ClassificationForm>
        </div>
      </details>
    </div>
  );
}

function Tree({ tree, holdings, held }: { tree: ClassificationTree; holdings: AllocationHolding[]; held: AllocationHolding[] }) {
  const headingId = `tree-${tree.id}`;
  const unsorted = held.filter((h) => !tree.splits.has(h.securityId));
  const sorted = held.filter((h) => tree.splits.has(h.securityId));
  return (
    <section aria-labelledby={headingId} className="flex flex-col gap-3">
      <h2 id={headingId} className="text-lg font-semibold">
        {tree.name}
      </h2>
      <div className="grid grid-cols-1 items-start gap-4 lg:grid-cols-2">
        {holdings.length > 0 ? <ClassifiedList label={`${tree.name}, all accounts`} rows={classifiedAllocation(holdings, tree.splits, tree.categories)} /> : <Empty>Nothing you own has a price yet.</Empty>}

        <div className="flex min-w-0 flex-col gap-3">
          {unsorted.length > 0 && (
            <div className="card p-4">
              <Tag tone="attention">Waiting for you</Tag>
              <h3 className="mt-2 font-semibold">{unsorted.length === 1 ? "1 holding isn't in a group" : `${unsorted.length} holdings aren't in a group`}</h3>
              <p className="mt-1 text-sm text-muted">Give each a share per group, up to 100% in all. A miner could be 60 gold and 40 copper.</p>
              <SplitList tree={tree} companies={unsorted} />
            </div>
          )}
          {sorted.length > 0 && (
            <Fold summary="Change how a holding splits">
              <SplitList tree={tree} companies={sorted} />
            </Fold>
          )}
          <Fold summary="Set your targets">
            <ClassificationForm action={setTargetsAction} label={`Targets for ${tree.name}`} button="Save targets">
              <input type="hidden" name="treeId" value={tree.id} />
              <PercentGrid fields={tree.categories.map((c) => ({ name: `target:${c.id}`, label: c.name, value: pct(c.target) }))} />
              <p className="text-muted">The share of your money you want in each. Leave one empty for no target.</p>
            </ClassificationForm>
          </Fold>
          <Fold summary={`Remove ${tree.name}`}>
            <ClassificationForm action={removeClassificationAction} label={`Remove ${tree.name}`} button="Remove for good">
              <input type="hidden" name="treeId" value={tree.id} />
              <p className="text-muted">This removes these groups, their targets and how each holding splits. Your trades are not touched.</p>
            </ClassificationForm>
          </Fold>
        </div>
      </div>
    </section>
  );
}

/** One row per holding, opening to its shares. */
function SplitList({ tree, companies }: { tree: ClassificationTree; companies: AllocationHolding[] }) {
  return (
    <ul className="mt-2 divide-y divide-border">
      {companies.map((h) => {
        const parts = tree.splits.get(h.securityId) ?? [];
        const split = new Map(parts.map((p) => [p.category, p.weight]));
        return (
          <li key={h.securityId}>
            <details className="text-[0.9375rem]">
              <summary className="flex min-h-11 cursor-pointer items-center justify-between gap-3">
                <span className="min-w-0 truncate">
                  <span className="font-semibold">{h.ticker}</span> <span className="text-muted">{h.name}</span>
                </span>
                <span className="shrink-0 text-right text-[0.84375rem] text-muted">{parts.length > 0 ? parts.map((p) => `${pct(p.weight)}% ${p.category}`).join(", ") : "Sort it"}</span>
              </summary>
              <div className="pb-4">
                <ClassificationForm action={setSplitAction} label={`${tree.name} split of ${h.ticker}`} button={`Save ${h.ticker}`}>
                  <input type="hidden" name="treeId" value={tree.id} />
                  <input type="hidden" name="securityId" value={h.securityId} />
                  <PercentGrid fields={tree.categories.map((c) => ({ name: `weight:${c.id}`, label: c.name, value: pct(split.get(c.name)) }))} />
                </ClassificationForm>
              </div>
            </details>
          </li>
        );
      })}
    </ul>
  );
}

function PercentGrid({ fields }: { fields: readonly { name: string; label: string; value: string }[] }) {
  return (
    <div className="grid grid-cols-2 items-end gap-3 sm:grid-cols-3">
      {fields.map((f) => (
        <label key={f.name} className="flex min-w-0 flex-col gap-1">
          {f.label}
          <span className="flex items-center gap-2">
            <input name={f.name} inputMode="decimal" defaultValue={f.value} className={input} />%
          </span>
        </label>
      ))}
    </div>
  );
}
